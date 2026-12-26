package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

type env struct {
	t    *testing.T
	base string
	home string
	h    http.Handler
}

func setup(t *testing.T) *env {
	base := t.TempDir()
	home := filepath.Join(base, "u1")
	if err := os.Mkdir(home, 0o755); err != nil {
		t.Fatal(err)
	}
	s, err := newService(base)
	if err != nil {
		t.Fatal(err)
	}
	return &env{t, base, home, s.handler()}
}

func (e *env) put(name, text string) {
	e.t.Helper()
	p := filepath.Join(e.home, name)
	os.MkdirAll(filepath.Dir(p), 0o755)
	if err := os.WriteFile(p, []byte(text), 0o644); err != nil {
		e.t.Fatal(err)
	}
}

func (e *env) get(name string) string {
	e.t.Helper()
	b, err := os.ReadFile(filepath.Join(e.home, name))
	if err != nil {
		e.t.Fatal(err)
	}
	return string(b)
}

// do sends a request as user u1 with 1 MB left; headers are "Name: value" and an empty value removes the header.
func (e *env) do(method, target, body string, headers ...string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, target, strings.NewReader(body))
	r.Header.Set("X-Ide-Home", "u1")
	r.Header.Set("X-Ide-Room", "1048576")
	for _, h := range headers {
		k, v, _ := strings.Cut(h, ": ")
		if r.Header.Set(k, v); v == "" {
			r.Header.Del(k)
		}
	}
	w := httptest.NewRecorder()
	e.h.ServeHTTP(w, r)
	return w
}

func (e *env) want(w *httptest.ResponseRecorder, status int, code string) map[string]any {
	e.t.Helper()
	var v map[string]any
	json.Unmarshal(w.Body.Bytes(), &v)
	if got, _ := v["code"].(string); w.Code != status || got != code {
		e.t.Fatalf("got %d %s, want %d %q", w.Code, w.Body, status, code)
	}
	return v
}

func file(p, rev string) string {
	return "/file?" + url.Values{"path": {p}, "rev": {rev}}.Encode()
}

func TestSaveKeepsForeignChanges(t *testing.T) {
	e := setup(t)
	e.put("a.txt", "one")
	os.Chmod(filepath.Join(e.home, "a.txt"), 0o755)
	r := e.do("GET", file("a.txt", ""), "")
	rev := r.Header().Get("X-Ide-Rev")
	if r.Body.String() != "one" || rev == "" {
		t.Fatal(r.Body, rev)
	}
	v := e.want(e.do("PUT", file("a.txt", rev), "two"), 200, "")
	if st, _ := os.Stat(filepath.Join(e.home, "a.txt")); st.Mode().Perm() != 0o755 {
		t.Fatal("mode lost:", st.Mode())
	}
	// The model or the terminal changes the file: the editor's next save must not erase that.
	e.put("a.txt", "from the terminal")
	c := e.want(e.do("PUT", file("a.txt", v["rev"].(string)), "three"), 412, "conflict")
	if e.get("a.txt") != "from the terminal" {
		t.Fatal("foreign change overwritten")
	}
	e.want(e.do("PUT", file("a.txt", c["rev"].(string)), "three"), 200, "")
	e.want(e.do("PUT", file("a.txt", "*"), "four"), 200, "")
	if e.get("a.txt") != "four" {
		t.Fatal(e.get("a.txt"))
	}
	// A deleted file is not brought back by a late autosave; a new one does not replace an existing one.
	os.Remove(filepath.Join(e.home, "a.txt"))
	e.want(e.do("PUT", file("a.txt", rev), "five"), 412, "conflict")
	e.want(e.do("PUT", file("a.txt", ""), "new"), 200, "")
	e.want(e.do("PUT", file("a.txt", ""), "again"), 409, "exists")
	if l, _ := os.ReadDir(e.home); len(l) != 1 {
		t.Fatal("temporary files left:", l)
	}
}

func TestNothingOutsideHome(t *testing.T) {
	e := setup(t)
	secret := filepath.Join(e.base, "secret")
	os.Mkdir(secret, 0o755)
	os.WriteFile(filepath.Join(secret, "key"), []byte("needle-secret"), 0o644)
	os.Symlink(secret, filepath.Join(e.home, "out"))
	os.Symlink("../secret/key", filepath.Join(e.home, "key"))
	for _, p := range []string{"out/key", "key"} {
		e.want(e.do("GET", file(p, ""), ""), 403, "outside")
		e.want(e.do("PUT", file(p, "*"), "x"), 403, "outside")
	}
	for _, p := range []string{"../secret/key", "/etc/passwd", "a/../../secret/key", ".", "a//b", "a\x00b"} {
		e.want(e.do("GET", file(p, ""), ""), 400, "path")
	}
	e.want(e.do("GET", "/tree?path=out", ""), 403, "outside")
	e.want(e.do("POST", "/mkdir", `{"path":"out/x"}`), 403, "outside")
	e.put("mine", "x")
	e.want(e.do("POST", "/move", `{"from":"mine","to":"out/mine"}`), 403, "outside")
	if w := e.do("GET", "/search?q=needle", ""); strings.Contains(w.Body.String(), "secret") {
		t.Fatal(w.Body)
	}
	if b, _ := os.ReadFile(filepath.Join(secret, "key")); string(b) != "needle-secret" {
		t.Fatal("changed outside of home")
	}
	os.Symlink(secret, filepath.Join(e.base, "u2"))
	for _, h := range []string{"..", ".", "u1/x", "", "u2"} {
		e.want(e.do("GET", "/tree", "", "X-Ide-Home: "+h), 400, "home")
	}
}

func TestLinkInsideHomeStaysLink(t *testing.T) {
	e := setup(t)
	e.put("real/conf", "one")
	os.Symlink("real/conf", filepath.Join(e.home, "conf"))
	e.want(e.do("PUT", file("conf", "*"), "two"), 200, "")
	if st, _ := os.Lstat(filepath.Join(e.home, "conf")); st.Mode()&os.ModeSymlink == 0 || e.get("real/conf") != "two" {
		t.Fatal("link replaced")
	}
}

func TestLimits(t *testing.T) {
	e := setup(t)
	e.put("a", "12345")
	e.want(e.do("PUT", file("a", "*"), "123456789", "X-Ide-Room: 3"), 507, "quota")
	e.want(e.do("PUT", file("a", "*"), "12", "X-Ide-Room: 0"), 200, "") // shrinking is fine when the disk is full
	e.want(e.do("PUT", file("a", "*"), "1", "X-Ide-Room: "), 403, "readonly")
	e.want(e.do("POST", "/mkdir", `{"path":"d"}`, "X-Ide-Room: "), 403, "readonly")
	e.want(e.do("PUT", file("a", "*"), strings.Repeat("x", maxFile+1), "X-Ide-Room: 99999999"), 413, "big")
	if e.get("a") != "12" {
		t.Fatal(e.get("a"))
	}
	if err := syscall.Mkfifo(filepath.Join(e.home, "pipe"), 0o644); err != nil {
		t.Fatal(err)
	}
	e.want(e.do("GET", file("pipe", ""), ""), 400, "notfile")
	e.want(e.do("PUT", file("pipe", "*"), "x"), 400, "notfile")
}

func TestTreeAndMove(t *testing.T) {
	e := setup(t)
	e.put("b.txt", "")
	e.put("A.txt", "")
	e.put("src/x", "")
	os.Symlink("src", filepath.Join(e.home, "zlink"))
	var v struct {
		Rev   string
		Items []item
	}
	json.Unmarshal(e.do("GET", "/tree", "").Body.Bytes(), &v)
	names := ""
	for _, i := range v.Items {
		names += i.Name + " "
	}
	if names != "src zlink A.txt b.txt " || !v.Items[1].Link || !v.Items[1].Dir {
		t.Fatal(v.Items)
	}
	e.want(e.do("POST", "/move", `{"from":"b.txt","to":"A.txt"}`), 409, "exists")
	e.want(e.do("POST", "/move", `{"from":"src","to":"src/in"}`), 400, "path")
	e.want(e.do("POST", "/move", `{"from":"b.txt","to":"src/b.txt"}`), 200, "")
	e.want(e.do("POST", "/mkdir", `{"path":"src"}`), 409, "exists")
	e.want(e.do("POST", "/mkdir", `{"path":"new"}`), 200, "")
	e.want(e.do("GET", "/tree?path=nope", ""), 404, "missing")
}

func TestChanges(t *testing.T) {
	e := setup(t)
	e.put("a", "1")
	rev := e.do("GET", file("a", ""), "").Header().Get("X-Ide-Rev")
	go func() { time.Sleep(200 * time.Millisecond); e.put("a", "22") }()
	begin := time.Now()
	b, _ := json.Marshal(map[string]any{"files": map[string]string{"a": rev, "gone": "x"}})
	w := e.do("POST", "/changes", string(b))
	if !strings.Contains(w.Body.String(), `"gone":""`) || time.Since(begin) > pollStep {
		t.Fatal(w.Body)
	}
	b, _ = json.Marshal(map[string]any{"files": map[string]string{"a": rev}})
	w = e.do("POST", "/changes", string(b))
	now := e.do("GET", file("a", ""), "").Header().Get("X-Ide-Rev")
	if !strings.Contains(w.Body.String(), now) || now == rev {
		t.Fatal(w.Body, now)
	}
}

func TestSearch(t *testing.T) {
	e := setup(t)
	e.put("src/a.js", "let total = 1;\r\n  // 😀 Total и ещё total\r\n")
	e.put("node_modules/x/i.js", "total")
	e.put("bin", "total\x00")
	e.put("ru.txt", "счёт счёта\n")
	run := func(q string) string {
		w := e.do("GET", "/search?"+q, "")
		if w.Code != 200 {
			t.Fatal(w.Code, w.Body)
		}
		b, _ := io.ReadAll(w.Body)
		return string(b)
	}
	all := run("q=total")
	for _, s := range []string{
		`{"p":"src/a.js","m":[[1,4,5,"let total = 1;",4],[2,8,5,"// 😀 Total и ещё total",6],[2,20,5,"// 😀 Total и ещё total",18]]}`,
		`"files":1`, `"hits":3`, `"cut":false`} {
		if !strings.Contains(all, s) {
			t.Fatalf("no %s in %s", s, all)
		}
	}
	if s := run("q=Total&case=1"); !strings.Contains(s, `"hits":1`) {
		t.Fatal(s)
	}
	if s := run("word=1&q=" + url.QueryEscape("счёт")); !strings.Contains(s, `"hits":1`) {
		t.Fatal(s)
	}
	if s := run("re=1&q=" + url.QueryEscape(`^\s*let \w+`)); !strings.Contains(s, `"hits":1`) {
		t.Fatal(s)
	}
	if s := run("q=total&base=src"); !strings.Contains(s, `"p":"src/a.js"`) {
		t.Fatal(s)
	}
	e.want(e.do("GET", "/search?re=1&q=(", ""), 400, "query")
	if s := e.do("GET", "/paths", "").Body.String(); s != "bin\nru.txt\nsrc/a.js\n" {
		t.Fatal(s)
	}
	e.put("many.txt", strings.Repeat("hit\n", 500))
	if s := run("q=hit"); !strings.Contains(s, `"hits":200`) {
		t.Fatal(s[len(s)-80:])
	}
}
