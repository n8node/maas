package llmproxy

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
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

func TestProxyURLValidationAndCredentials(t *testing.T) {
	if _, err := (Config{Protocol: "socks5", Host: "localhost", Port: 1080}).URL(); err == nil {
		t.Fatal("expected SOCKS5 rejection")
	}
	config, err := ParseProxyURL("https://user%40name:p%40ss@example.com:8443/")
	if err != nil {
		t.Fatal(err)
	}
	if config.Protocol != "https" || config.Host != "example.com" || config.Port != 8443 || config.Username != "user@name" || config.Password != "p@ss" {
		t.Fatalf("unexpected config %+v", config)
	}
	proxyURL, err := config.URL()
	if err != nil {
		t.Fatal(err)
	}
	if proxyURL.Host != "example.com:8443" || proxyURL.User == nil {
		t.Fatalf("unexpected URL %v", proxyURL)
	}
	if _, err := ParseProxyURL("http://secret@bad host:8080"); err == nil || strings.Contains(err.Error(), "secret") {
		t.Fatalf("expected sanitized parse error, got %v", err)
	}
}

func TestProxyConfigsUsesActiveURLAndLegacyFallback(t *testing.T) {
	fallback := &Config{Protocol: "http", Host: "legacy.example", Port: 8080}
	configs, err := proxyConfigs(&Config{
		ProxyURLs: []string{"http://first.example:8001", "http://active.example:8002", "http://first.example:8001"},
		ActiveURL: "http://active.example:8002",
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(configs) != 2 || configs[0].Host != "active.example" || configs[1].Host != "first.example" {
		t.Fatalf("unexpected pool order: %+v", configs)
	}
	legacy, err := proxyConfigs(fallback)
	if err != nil {
		t.Fatal(err)
	}
	if len(legacy) != 1 || legacy[0] != fallback {
		t.Fatalf("unexpected legacy config: %+v", legacy)
	}
}

func TestNewHTTPClientFailsOverOnHTTPFailure(t *testing.T) {
	var firstRequests atomic.Int32
	first := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		firstRequests.Add(1)
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer first.Close()

	var secondRequests atomic.Int32
	second := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		secondRequests.Add(1)
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, "ok")
	}))
	defer second.Close()

	client, err := NewHTTPClient(context.Background(), &Config{
		ProxyURLs:    []string{first.URL, second.URL},
		ActiveURL:    first.URL,
		AutoFailover: true,
	}, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	request, err := http.NewRequest(http.MethodGet, "http://target.invalid/resource", nil)
	if err != nil {
		t.Fatal(err)
	}
	response, err := client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("expected successful failover, got %s", response.Status)
	}
	if firstRequests.Load() != 1 || secondRequests.Load() != 1 {
		t.Fatalf("unexpected proxy requests: first=%d second=%d", firstRequests.Load(), secondRequests.Load())
	}
}

func TestNewHTTPClientFailsOverOnForbiddenResponse(t *testing.T) {
	var firstRequests atomic.Int32
	first := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		firstRequests.Add(1)
		body, err := io.ReadAll(r.Body)
		if err != nil || string(body) != `{"input":"test"}` {
			t.Errorf("first proxy request body = %q, err=%v", body, err)
		}
		w.WriteHeader(http.StatusForbidden)
		_, _ = io.WriteString(w, `{"error":"Access denied by security policy."}`)
	}))
	defer first.Close()

	var secondRequests atomic.Int32
	second := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		secondRequests.Add(1)
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, `{"data":[{"embedding":[0.1]}]}`)
	}))
	defer second.Close()

	client, err := NewHTTPClient(context.Background(), &Config{
		ProxyURLs:    []string{first.URL, second.URL},
		ActiveURL:    first.URL,
		AutoFailover: true,
	}, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	request, err := http.NewRequest(http.MethodPost, "http://target.invalid/embeddings", strings.NewReader(`{"input":"test"}`))
	if err != nil {
		t.Fatal(err)
	}
	if request.GetBody == nil {
		t.Fatal("embedding request body should be replayable for proxy failover")
	}
	response, err := client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("expected successful failover after 403, got %s", response.Status)
	}
	if firstRequests.Load() != 1 || secondRequests.Load() != 1 {
		t.Fatalf("unexpected proxy requests: first=%d second=%d", firstRequests.Load(), secondRequests.Load())
	}
	body, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(body), `"embedding"`) {
		t.Fatalf("response body = %s, want successful embedding response", body)
	}
}

func TestNewHTTPClientFailsOverOnTransportError(t *testing.T) {
	second := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer second.Close()

	client, err := NewHTTPClient(context.Background(), &Config{
		ProxyURLs:    []string{"http://127.0.0.1:1", second.URL},
		AutoFailover: true,
	}, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	request, err := http.NewRequest(http.MethodGet, "http://target.invalid/resource", nil)
	if err != nil {
		t.Fatal(err)
	}
	response, err := client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("expected successful failover, got %s", response.Status)
	}
}
