// premier-ide is the file service behind the web IDE. The site (ide.js) starts it as a child process and is its
// only client: it checks the session and the plan, then names the user's home folder in the X-Ide-* headers.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

type service struct {
	base  *os.Root // data/cloud: every user's home is a folder in it
	files keyed    // serialises compare-and-replace of one file
	heavy chan struct{}
	mu    sync.Mutex
	busy  map[string]int // home -> running searches and listings
}

// call is one request with the user's home opened. All paths go through root, so neither ".." nor a symlink
// planted by a program in the user's container can reach outside of it.
type call struct {
	s     *service
	w     http.ResponseWriter
	r     *http.Request
	home  string
	root  *os.Root
	room  int64 // bytes the user may still add; -1: read only
	owner *owner
}

type owner struct{ uid, gid int }

type fail struct {
	status int
	code   string
	extra  map[string]any
}

func (f *fail) Error() string { return f.code }

func newService(dir string) (*service, error) {
	base, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	return &service{base: base, heavy: make(chan struct{}, max(2, runtime.NumCPU()/2)), busy: map[string]int{}}, nil
}

var homeName = regexp.MustCompile(`^[a-zA-Z0-9_.-]{1,60}$`)

func (s *service) handler() http.Handler {
	mux := http.NewServeMux()
	on := func(pattern string, write bool, fn func(*call) error) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			c, err := s.open(w, r, write)
			if err == nil {
				defer c.root.Close()
				err = fn(c)
			}
			if err != nil && r.Context().Err() == nil {
				writeError(w, err)
			}
		})
	}
	on("GET /tree", false, (*call).tree)
	on("GET /file", false, (*call).read)
	on("PUT /file", true, (*call).write)
	on("POST /mkdir", true, (*call).mkdir)
	on("POST /move", true, (*call).move)
	on("GET /paths", false, (*call).paths)
	on("GET /search", false, (*call).search)
	on("POST /changes", false, (*call).changes)
	return mux
}

func (s *service) open(w http.ResponseWriter, r *http.Request, write bool) (*call, error) {
	c := &call{s: s, w: w, r: r, home: r.Header.Get("X-Ide-Home"), room: -1}
	if !homeName.MatchString(c.home) || c.home == "." || c.home == ".." {
		return nil, &fail{status: 400, code: "home"}
	}
	if v := r.Header.Get("X-Ide-Room"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil || n < 0 {
			return nil, &fail{status: 400, code: "room"}
		}
		c.room = n
	}
	if write && c.room < 0 {
		return nil, &fail{status: 403, code: "readonly"}
	}
	if u, g, ok := strings.Cut(r.Header.Get("X-Ide-Owner"), ":"); ok {
		uid, e1 := strconv.Atoi(u)
		gid, e2 := strconv.Atoi(g)
		if e1 != nil || e2 != nil {
			return nil, &fail{status: 400, code: "owner"}
		}
		c.owner = &owner{uid, gid}
	}
	// A home that is itself a link would lead into another user's folder.
	if st, err := s.base.Lstat(c.home); err != nil {
		return nil, err
	} else if !st.IsDir() {
		return nil, &fail{status: 400, code: "home"}
	}
	root, err := s.base.OpenRoot(c.home)
	if err != nil {
		return nil, err
	}
	c.root = root
	return c, nil
}

// path turns a client path ("" is the home folder) into one that os.Root accepts.
func clean(p string, allowHome bool) (string, error) {
	if p == "" && allowHome {
		return ".", nil
	}
	if p == "." || len(p) > 4096 || !fs.ValidPath(p) || strings.ContainsRune(p, 0) {
		return "", &fail{status: 400, code: "path"}
	}
	return p, nil
}

func (c *call) json(v any) error {
	c.w.Header().Set("Content-Type", "application/json; charset=utf-8")
	return json.NewEncoder(c.w).Encode(v)
}

// slot limits full walks of the disk: two per user, half of the cores for everyone together.
func (c *call) slot(ctx context.Context) (func(), error) {
	s := c.s
	s.mu.Lock()
	if s.busy[c.home] >= 2 {
		s.mu.Unlock()
		return nil, &fail{status: 429, code: "busy"}
	}
	s.busy[c.home]++
	s.mu.Unlock()
	leave := func() {
		s.mu.Lock()
		if s.busy[c.home]--; s.busy[c.home] <= 0 {
			delete(s.busy, c.home)
		}
		s.mu.Unlock()
	}
	select {
	case s.heavy <- struct{}{}:
		return func() { <-s.heavy; leave() }, nil
	case <-ctx.Done():
		leave()
		return nil, ctx.Err()
	}
}

func writeError(w http.ResponseWriter, err error) {
	f := &fail{}
	var big *http.MaxBytesError
	switch {
	case errors.As(err, &f):
	case errors.As(err, &big):
		f = &fail{status: 413, code: "big"}
	case errors.Is(err, fs.ErrNotExist):
		f = &fail{status: 404, code: "missing"}
	case errors.Is(err, fs.ErrExist), errors.Is(err, syscall.ENOTEMPTY):
		f = &fail{status: 409, code: "exists"}
	case errors.Is(err, syscall.ENOSPC), errors.Is(err, syscall.EDQUOT):
		f = &fail{status: 507, code: "disk"}
	case errors.Is(err, fs.ErrPermission):
		f = &fail{status: 403, code: "denied"}
	case errors.Is(err, syscall.ENOTDIR), errors.Is(err, syscall.EISDIR), errors.Is(err, syscall.EINVAL), errors.Is(err, syscall.ENAMETOOLONG):
		f = &fail{status: 400, code: "path"}
	case strings.Contains(err.Error(), "path escapes from parent"):
		f = &fail{status: 403, code: "outside"}
	default:
		log.Print(err)
		f = &fail{status: 500, code: "internal"}
	}
	body := map[string]any{"code": f.code}
	for k, v := range f.extra {
		body[k] = v
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(f.status)
	json.NewEncoder(w).Encode(body)
}

// keyed is a set of mutexes by name; a name takes memory only while somebody holds or awaits it.
type keyed struct {
	mu sync.Mutex
	m  map[string]*entry
}
type entry struct {
	sync.Mutex
	n int
}

func (k *keyed) lock(name string) func() {
	k.mu.Lock()
	if k.m == nil {
		k.m = map[string]*entry{}
	}
	e := k.m[name]
	if e == nil {
		e = &entry{}
		k.m[name] = e
	}
	e.n++
	k.mu.Unlock()
	e.Lock()
	return func() {
		e.Unlock()
		k.mu.Lock()
		if e.n--; e.n == 0 {
			delete(k.m, name)
		}
		k.mu.Unlock()
	}
}

func main() {
	log.SetFlags(0)
	log.SetPrefix("premier-ide: ")
	socket := flag.String("socket", "", "unix socket to listen on")
	dir := flag.String("root", "", "folder with the users' home folders")
	flag.Parse()
	s, err := newService(*dir)
	if err != nil {
		log.Fatal(err)
	}
	l, err := net.Listen("unix", *socket)
	if err != nil {
		log.Fatal(err)
	}
	if err := os.Chmod(*socket, 0o600); err != nil {
		log.Fatal(err)
	}
	os.Stdout.WriteString("ready\n")
	srv := &http.Server{Handler: s.handler(), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: time.Minute}
	// The site holds our stdin. When it is gone, for any reason, there is nobody left to serve.
	go func() {
		io.Copy(io.Discard, os.Stdin)
		ctx, stop := context.WithTimeout(context.Background(), 2*time.Second)
		defer stop()
		srv.Shutdown(ctx)
		os.Exit(0)
	}()
	if err := srv.Serve(l); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
	select {}
}
