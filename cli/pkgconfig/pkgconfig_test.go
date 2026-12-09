package pkgconfig

import (
	"os"
	"path/filepath"
	"testing"
)

type prefs struct {
	Contexts map[string]struct {
		Value string `toml:"value"`
	} `toml:"contexts"`
}

func TestSaveThenLoad_KeepsAContextNameWithDotsAndAPort(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("TINYCLD_CONFIG_DIR", dir)
	in := prefs{Contexts: map[string]struct {
		Value string `toml:"value"`
	}{"127.0.0.1:7200": {Value: "a"}, "acme.example.com": {Value: "b"}}}
	if err := Save("zoo", in); err != nil {
		t.Fatal(err)
	}
	var out prefs
	if err := Load("zoo", &out); err != nil {
		t.Fatal(err)
	}
	if out.Contexts["127.0.0.1:7200"].Value != "a" || out.Contexts["acme.example.com"].Value != "b" {
		t.Fatalf("round trip = %+v", out)
	}
	info, err := os.Stat(filepath.Join(dir, "zoo.toml"))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm()&0o077 != 0 {
		t.Errorf("zoo.toml mode = %v, want owner-only", info.Mode().Perm())
	}
}

func TestLoad_AMissingFileLeavesTheValue(t *testing.T) {
	t.Setenv("TINYCLD_CONFIG_DIR", t.TempDir())
	out := prefs{}
	if err := Load("zoo", &out); err != nil {
		t.Fatal(err)
	}
	if out.Contexts != nil {
		t.Errorf("Load of a missing file = %+v, want the value unchanged", out)
	}
}

func TestNames_CoreFileAndBadNamesAreRefused(t *testing.T) {
	t.Setenv("TINYCLD_CONFIG_DIR", t.TempDir())
	for _, name := range []string{"config", "", "Zoo", "../zoo", "zoo.toml", "a234567890123456789012345678901234"} {
		if err := Save(name, prefs{}); err == nil {
			t.Errorf("Save(%q) = nil, want an error", name)
		}
		if err := Load(name, &prefs{}); err == nil {
			t.Errorf("Load(%q) = nil, want an error", name)
		}
	}
}
