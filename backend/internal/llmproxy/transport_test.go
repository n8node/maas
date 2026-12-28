package llmproxy

import (
	"context"
	"net/http"
	"testing"
	"time"
)

func TestHTTPClientIgnoresEnvironmentProxy(t *testing.T) {
	t.Setenv("HTTP_PROXY", "http://127.0.0.1:1")
	t.Setenv("HTTPS_PROXY", "http://127.0.0.1:1")
	client, err := NewHTTPClient(context.Background(), nil, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	transport, ok := client.Transport.(*http.Transport)
	if !ok {
		t.Fatalf("unexpected transport %T", client.Transport)
	}
	req, err := http.NewRequest(http.MethodGet, "https://example.com", nil)
	if err != nil {
		t.Fatal(err)
	}
	proxy, err := transport.Proxy(req)
	if err != nil {
		t.Fatal(err)
	}
	if proxy != nil {
		t.Fatalf("expected direct transport, got %v", proxy)
	}
}

func TestProxyURLValidation(t *testing.T) {
	if _, err := (Config{Protocol: "socks5", Host: "localhost", Port: 1080}).URL(); err == nil {
		t.Fatal("expected SOCKS5 rejection")
	}
	u, err := (Config{Protocol: "https", Host: "proxy.example", Port: 8443, Username: "user", Password: "pass"}).URL()
	if err != nil {
		t.Fatal(err)
	}
	if u.Host != "proxy.example:8443" || u.User == nil {
		t.Fatalf("unexpected URL %v", u)
	}
}
