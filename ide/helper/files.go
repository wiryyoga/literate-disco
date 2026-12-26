package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const (
	maxFile    = 8 << 20 // the editor does not open anything larger
	maxEntries = 20000   // in one folder
	tmpPrefix  = ".premier-ide-"
)

// revision changes whenever the file does: a save replaces the inode, everything else moves mtime or size.
func revision(st fs.FileInfo) string {
	ino := uint64(0)
	if s, ok := st.Sys().(*syscall.Stat_t); ok {
		ino = s.Ino
	}
	return fmt.Sprintf("%x-%x-%x", ino, st.ModTime().UnixNano(), st.Size())
}

type item struct {
	Name string `json:"n"`
	Dir  bool   `json:"d,omitempty"`
	Link bool   `json:"l,omitempty"`
}

func (c *call) tree() error {
	p, err := clean(c.r.URL.Query().Get("path"), true)
	if err != nil {
		return err
	}
	d, err := c.root.OpenRoot(p)
	if err != nil {
		return err
	}
	defer d.Close()
	f, err := d.Open(".")
	if err != nil {
		return err
	}
	defer f.Close()
	// Stat before reading: a change made in between is then noticed by the next poll.
	st, err := f.Stat()
	if err != nil {
		return err
	}
	list, err := f.ReadDir(maxEntries + 1)
	if err != nil && err != io.EOF {
		return err
	}
	cut := len(list) > maxEntries
	if cut {
		list = list[:maxEntries]
	}
	out := make([]item, 0, len(list))
	for _, e := range list {
		if strings.HasPrefix(e.Name(), tmpPrefix) {
			continue
		}
		it := item{Name: e.Name(), Dir: e.IsDir(), Link: e.Type()&fs.ModeSymlink != 0}
		if it.Link {
			if t, err := d.Stat(e.Name()); err == nil {
				it.Dir = t.IsDir()
			}
		}
		out = append(out, it)
	}
	keys := make(map[string]string, len(out))
	for _, it := range out {
		keys[it.Name] = strings.ToLower(it.Name)
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Dir != b.Dir {
			return a.Dir
		}
		if x, y := keys[a.Name], keys[b.Name]; x != y {
			return x < y
		}
		return a.Name < b.Name
	})
	return c.json(map[string]any{"rev": revision(st), "items": out, "cut": cut})
}

// openRegular never blocks on a FIFO and refuses devices.
func openRegular(root *os.Root, p string) (*os.File, fs.FileInfo, error) {
	f, err := root.OpenFile(p, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, nil, err
	}
	st, err := f.Stat()
	if err == nil && !st.Mode().IsRegular() {
		err = &fail{status: 400, code: "notfile"}
	}
	if err != nil {
		f.Close()
		return nil, nil, err
	}
	return f, st, nil
}

func (c *call) read() error {
	p, err := clean(c.r.URL.Query().Get("path"), false)
	if err != nil {
		return err
	}
	f, st, err := openRegular(c.root, p)
	if err != nil {
		return err
	}
	defer f.Close()
	if st.Size() > maxFile {
		return &fail{status: 413, code: "big", extra: map[string]any{"size": st.Size()}}
	}
	data, err := io.ReadAll(io.LimitReader(f, maxFile+1))
	if err != nil {
		return err
	}
	if len(data) > maxFile {
		return &fail{status: 413, code: "big", extra: map[string]any{"size": len(data)}}
	}
	h := c.w.Header()
	h.Set("Content-Type", "application/octet-stream")
	h.Set("Content-Length", strconv.Itoa(len(data)))
	h.Set("X-Ide-Rev", revision(st))
	c.w.Write(data)
	return nil
}

// write replaces a file if it is still the one the editor has seen (?rev=). An empty rev creates a new file and
// "*" overwrites whatever is there.
func (c *call) write() error {
	q := c.r.URL.Query()
	p, err := clean(q.Get("path"), false)
	if err != nil {
		return err
	}
	r := c.r.Body
	if c.r.ContentLength > maxFile {
		return &fail{status: 413, code: "big"}
	}
	data, err := io.ReadAll(io.LimitReader(r, maxFile+1))
	if err != nil {
		return err
	}
	if len(data) > maxFile {
		return &fail{status: 413, code: "big"}
	}
	defer c.s.files.lock(c.home + "\n" + p)()

	want, have, size := q.Get("rev"), "", int64(0)
	st, err := c.root.Stat(p)
	switch {
	case err == nil:
		if !st.Mode().IsRegular() {
			return &fail{status: 400, code: "notfile"}
		}
		have, size = revision(st), st.Size()
	case !errors.Is(err, fs.ErrNotExist):
		return err
	}
	if want == "" && have != "" {
		return fs.ErrExist
	}
	if want != "*" && want != have {
		return &fail{status: 412, code: "conflict", extra: map[string]any{"rev": have}}
	}
	grow := int64(len(data)) - size
	if grow > 0 && grow > c.room {
		return &fail{status: 507, code: "quota"}
	}
	rev, err := c.replace(p, st, data)
	if err != nil {
		return err
	}
	return c.json(map[string]any{"rev": rev, "grow": grow})
}

func (c *call) replace(p string, old fs.FileInfo, data []byte) (string, error) {
	// A link keeps pointing where it did: its target is rewritten in place.
	if l, err := c.root.Lstat(p); err == nil && l.Mode()&fs.ModeSymlink != 0 {
		f, err := c.root.OpenFile(p, os.O_WRONLY|os.O_TRUNC|syscall.O_NONBLOCK, 0)
		if err != nil {
			return "", err
		}
		return finish(f, data)
	}
	dir, err := c.root.OpenRoot(path.Dir(p))
	if err != nil {
		return "", err
	}
	defer dir.Close()
	id := make([]byte, 8)
	rand.Read(id)
	tmp := tmpPrefix + hex.EncodeToString(id) + ".tmp"
	f, err := dir.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return "", err
	}
	own := c.owner
	if old != nil {
		f.Chmod(old.Mode().Perm())
		if s, ok := old.Sys().(*syscall.Stat_t); ok && own != nil {
			own = &owner{int(s.Uid), int(s.Gid)}
		}
	}
	if own != nil {
		if err := f.Chown(own.uid, own.gid); err != nil {
			f.Close()
			dir.Remove(tmp)
			return "", err
		}
	}
	rev, err := finish(f, data)
	if err == nil {
		err = dir.Rename(tmp, path.Base(p))
	}
	if err != nil {
		dir.Remove(tmp)
		return "", err
	}
	return rev, nil
}

func finish(f *os.File, data []byte) (string, error) {
	_, err := f.Write(data)
	st, e := f.Stat()
	if err == nil {
		err = e
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return "", err
	}
	return revision(st), nil
}

func (c *call) body(v any) error {
	if err := json.NewDecoder(io.LimitReader(c.r.Body, 1<<18)).Decode(v); err != nil {
		return &fail{status: 400, code: "body"}
	}
	return nil
}

func (c *call) mkdir() error {
	var b struct{ Path string }
	if err := c.body(&b); err != nil {
		return err
	}
	p, err := clean(b.Path, false)
	if err != nil {
		return err
	}
	if err := c.root.Mkdir(p, 0o755); err != nil {
		return err
	}
	if c.owner != nil {
		if err := c.root.Lchown(p, c.owner.uid, c.owner.gid); err != nil {
			return err
		}
	}
	return c.json(map[string]any{"ok": true})
}

func (c *call) move() error {
	var b struct{ From, To string }
	if err := c.body(&b); err != nil {
		return err
	}
	from, err := clean(b.From, false)
	if err != nil {
		return err
	}
	to, err := clean(b.To, false)
	if err != nil {
		return err
	}
	// One lock for all moves of a user: rename would silently replace an existing file.
	defer c.s.files.lock(c.home + "\nmove")()
	if _, err := c.root.Lstat(to); err == nil {
		return fs.ErrExist
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if err := c.root.Rename(from, to); err != nil {
		return err
	}
	return c.json(map[string]any{"ok": true})
}

const (
	pollStep  = 600 * time.Millisecond
	pollLimit = 25 * time.Second
	pollMax   = 500
)

// changes waits until something the editor shows differs from what it has seen, and returns the new revisions
// ("" is a deleted entry). Comparing stat results needs no inotify watches, which are a limited system resource.
func (c *call) changes() error {
	var b struct{ Dirs, Files map[string]string }
	if err := c.body(&b); err != nil {
		return err
	}
	if len(b.Dirs)+len(b.Files) > pollMax {
		return &fail{status: 400, code: "body"}
	}
	for _, m := range []map[string]string{b.Dirs, b.Files} {
		for p := range m {
			if _, err := clean(p, true); err != nil {
				return err
			}
		}
	}
	look := func(m map[string]string, dirs bool) map[string]string {
		out := map[string]string{}
		for p, seen := range m {
			q, _ := clean(p, true)
			now := ""
			if st, err := c.root.Stat(q); err == nil && st.IsDir() == dirs {
				now = revision(st)
			}
			if now != seen {
				out[p] = now
			}
		}
		return out
	}
	end := time.After(pollLimit)
	tick := time.NewTicker(pollStep)
	defer tick.Stop()
	for {
		dirs, files := look(b.Dirs, true), look(b.Files, false)
		if len(dirs)+len(files) > 0 {
			return c.json(map[string]any{"dirs": dirs, "files": files})
		}
		select {
		case <-tick.C:
		case <-end:
			return c.json(map[string]any{})
		case <-c.r.Context().Done():
			return c.r.Context().Err()
		}
	}
}
