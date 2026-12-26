package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	maxPaths      = 50000
	maxDepth      = 40
	walkLimit     = 20 * time.Second
	maxSearched   = 2 << 20 // larger files are data, not source
	maxHits       = 2000
	maxHitsInFile = 200
	maxSnippet    = 200 // characters
)

// Dependencies and caches: nobody looks for their own code there.
var skipDirs = map[string]bool{
	"node_modules": true, ".git": true, ".hg": true, ".svn": true, "__pycache__": true, ".venv": true, "venv": true,
	"site-packages": true, "bower_components": true, ".cache": true, ".npm": true, ".local": true, ".premier": true, ".next": true, ".gradle": true,
}

// walk visits regular files in name order. Links are not followed, so it cannot loop.
func walk(ctx context.Context, root *os.Root, rel string, depth int, visit func(rel string) bool) bool {
	d, err := root.Open(".")
	if err != nil {
		return true
	}
	list, err := d.ReadDir(-1)
	d.Close()
	if err != nil {
		return true
	}
	var dirs []fs.DirEntry
	for _, e := range list {
		if ctx.Err() != nil {
			return false
		}
		name := e.Name()
		switch {
		case e.IsDir():
			if !skipDirs[name] && depth < maxDepth {
				dirs = append(dirs, e)
			}
		case e.Type().IsRegular() && !strings.HasPrefix(name, tmpPrefix) && utf8.ValidString(name):
			if !visit(path.Join(rel, name)) {
				return false
			}
		}
	}
	for _, e := range dirs {
		if !utf8.ValidString(e.Name()) {
			continue
		}
		sub, err := root.OpenRoot(e.Name())
		if err != nil {
			continue
		}
		ok := walk(ctx, sub, path.Join(rel, e.Name()), depth+1, visit)
		sub.Close()
		if !ok {
			return false
		}
	}
	return true
}

func (c *call) start() (string, *os.Root, error) {
	p, err := clean(c.r.URL.Query().Get("base"), true)
	if err != nil {
		return "", nil, err
	}
	d, err := c.root.OpenRoot(p)
	if p == "." {
		p = ""
	}
	return p, d, err
}

// paths lists every file for the "go to file" box, one per line.
func (c *call) paths() error {
	ctx, stop := context.WithTimeout(c.r.Context(), walkLimit)
	defer stop()
	leave, err := c.slot(ctx)
	if err != nil {
		return err
	}
	defer leave()
	base, d, err := c.start()
	if err != nil {
		return err
	}
	defer d.Close()
	var out bytes.Buffer
	n := 0
	walk(ctx, d, base, 0, func(rel string) bool {
		if strings.ContainsRune(rel, '\n') {
			return true
		}
		out.WriteString(rel)
		out.WriteByte('\n')
		n++
		return n < maxPaths
	})
	c.w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	c.w.Write(out.Bytes())
	return nil
}

// hit is [line, column, length, text, column in text]; columns are in UTF-16 units, like in the browser.
type hit [5]any

type found struct {
	Path string `json:"p"`
	Hits []hit  `json:"m"`
}

type query struct {
	re      *regexp.Regexp
	word    bool
	literal bool
}

func parseQuery(q string, useCase, word, re bool) (*query, error) {
	if q == "" || len(q) > 1000 {
		return nil, &fail{status: 400, code: "query"}
	}
	if !re {
		q = regexp.QuoteMeta(q)
	}
	if !useCase {
		q = "(?i)" + q
	}
	x, err := regexp.Compile(q) // RE2: linear time on any pattern
	if err != nil {
		return nil, &fail{status: 400, code: "query"}
	}
	return &query{x, word, !re}, nil
}

func isWord(r rune) bool { return r == '_' || unicode.IsLetter(r) || unicode.IsDigit(r) }

// in finds matches in one line. Word borders are checked by hand: \b in RE2 knows only Latin letters.
func (q *query) in(line []byte, max int) [][]int {
	all := q.re.FindAllIndex(line, max)
	out := all[:0]
	for _, m := range all {
		if m[0] == m[1] {
			continue
		}
		if q.word {
			before, _ := utf8.DecodeLastRune(line[:m[0]])
			after, _ := utf8.DecodeRune(line[m[1]:])
			if (m[0] > 0 && isWord(before)) || (m[1] < len(line) && isWord(after)) {
				continue
			}
		}
		out = append(out, m)
	}
	return out
}

func utf16len(b []byte) int {
	n := 0
	for len(b) > 0 {
		r, size := utf8.DecodeRune(b)
		if r >= 0x10000 {
			n++
		}
		n++
		b = b[size:]
	}
	return n
}

func snippet(line []byte, from, to int) (string, int) {
	start := from
	for n := 0; start > 0 && n < 40; n++ {
		_, size := utf8.DecodeLastRune(line[:start])
		start -= size
	}
	end := start
	for n := 0; end < len(line) && n < maxSnippet; n++ {
		_, size := utf8.DecodeRune(line[end:])
		end += size
	}
	text := line[start:end]
	trimmed := bytes.TrimLeft(text[:min(from, end)-start], " \t")
	cut := min(from, end) - start - len(trimmed)
	return strings.ToValidUTF8(string(text[cut:]), "\uFFFD"), utf16len(trimmed)
}

func (q *query) file(data []byte) []hit {
	if q.literal && !q.re.Match(data) {
		return nil
	}
	var out []hit
	for n := 1; len(data) > 0 && len(out) < maxHitsInFile; n++ {
		line := data
		if i := bytes.IndexByte(data, '\n'); i >= 0 {
			line, data = data[:i], data[i+1:]
		} else {
			data = nil
		}
		line = bytes.TrimSuffix(line, []byte("\r"))
		for _, m := range q.in(line, maxHitsInFile-len(out)) {
			text, at := snippet(line, m[0], m[1])
			out = append(out, hit{n, utf16len(line[:m[0]]), utf16len(line[m[0]:m[1]]), text, at})
		}
	}
	return out
}

func (c *call) search() error {
	v := c.r.URL.Query()
	q, err := parseQuery(v.Get("q"), v.Get("case") == "1", v.Get("word") == "1", v.Get("re") == "1")
	if err != nil {
		return err
	}
	ctx, stop := context.WithTimeout(c.r.Context(), walkLimit)
	defer stop()
	leave, err := c.slot(ctx)
	if err != nil {
		return err
	}
	defer leave()
	base, d, err := c.start()
	if err != nil {
		return err
	}
	defer d.Close()

	c.w.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
	names, results := make(chan string, 256), make(chan found, 64)
	go func() {
		defer close(names)
		walk(ctx, d, base, 0, func(rel string) bool {
			select {
			case names <- rel:
				return true
			case <-ctx.Done():
				return false
			}
		})
	}()
	var wg sync.WaitGroup
	for range min(8, runtime.NumCPU()) {
		wg.Go(func() {
			for rel := range names {
				hits := q.file(c.source(rel))
				if len(hits) == 0 {
					continue
				}
				select {
				case results <- found{rel, hits}:
				case <-ctx.Done():
				}
			}
		})
	}
	go func() { wg.Wait(); close(results) }()

	enc, total, files, cut := json.NewEncoder(c.w), 0, 0, false
	flush, _ := c.w.(http.Flusher)
	for f := range results {
		if cut {
			continue // the walk is being cancelled: let the workers finish
		}
		if total+len(f.Hits) > maxHits {
			f.Hits, cut = f.Hits[:maxHits-total], true
			stop()
		}
		total, files = total+len(f.Hits), files+1
		if len(f.Hits) > 0 {
			enc.Encode(f)
		}
		if flush != nil && (files < 20 || files%20 == 0) {
			flush.Flush()
		}
	}
	if c.r.Context().Err() == nil {
		enc.Encode(map[string]any{"done": true, "hits": total, "files": files, "cut": cut || ctx.Err() != nil})
	}
	return nil
}

// source returns the text of a file worth searching, or nil.
func (c *call) source(rel string) []byte {
	f, st, err := openRegular(c.root, rel)
	if err != nil {
		return nil
	}
	defer f.Close()
	if st.Size() > maxSearched {
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(f, maxSearched))
	if err != nil || bytes.IndexByte(data[:min(len(data), 8000)], 0) >= 0 {
		return nil
	}
	return data
}
