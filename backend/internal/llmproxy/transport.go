package llmproxy

import (
	"bytes"
	"context"
	"crypto/tls"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Config describes a proxy and, when ProxyURLs is set, its proxy URL pool.
// ProxyURLs is the source of truth for pooled proxies; Protocol, Host, Port,
// Username, and Password are retained for the legacy single-proxy format.
type Config struct {
	Protocol string
	Host     string
	Port     int
	Username string
	Password string

	ProxyURLs    []string
	ActiveURL    string
	AutoFailover bool
}

func (c Config) URL() (*url.URL, error) {
	scheme := strings.ToLower(strings.TrimSpace(c.Protocol))
	if scheme != "http" && scheme != "https" {
		return nil, fmt.Errorf("unsupported proxy protocol %q", c.Protocol)
	}
	host := strings.TrimSpace(c.Host)
	if host == "" || c.Port < 1 || c.Port > 65535 {
		return nil, fmt.Errorf("proxy host and port are required")
	}
	u := &url.URL{Scheme: scheme, Host: net.JoinHostPort(host, strconv.Itoa(c.Port))}
	if c.Username != "" {
		u.User = url.UserPassword(c.Username, c.Password)
	}
	return u, nil
}

// ParseProxyURL parses a proxy URL without including credentials in errors.
func ParseProxyURL(raw string) (*Config, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, fmt.Errorf("proxy URL is empty")
	}
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" || u.User == nil && u.Host == "" {
		return nil, fmt.Errorf("invalid proxy URL")
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return nil, fmt.Errorf("unsupported proxy protocol %q", u.Scheme)
	}
	if u.Path != "" && u.Path != "/" || u.RawQuery != "" || u.Fragment != "" {
		return nil, fmt.Errorf("invalid proxy URL")
	}

	port := 0
	if value := u.Port(); value != "" {
		port, err = strconv.Atoi(value)
		if err != nil || port < 1 || port > 65535 {
			return nil, fmt.Errorf("invalid proxy URL")
		}
	} else if scheme == "https" {
		port = 443
	} else {
		port = 80
	}

	config := &Config{Protocol: scheme, Host: u.Hostname(), Port: port}
	if u.User != nil {
		config.Username = u.User.Username()
		config.Password, _ = u.User.Password()
	}
	return config, nil
}

// ProxyConfigs parses a line-based proxy URL pool, using fallback for legacy records.
func ProxyConfigs(proxyURLs []string, activeURL string, fallback *Config) ([]*Config, error) {
	if fallback == nil && len(proxyURLs) == 0 {
		return nil, nil
	}
	config := Config{ProxyURLs: proxyURLs, ActiveURL: activeURL}
	if fallback != nil {
		config.Protocol = fallback.Protocol
		config.Host = fallback.Host
		config.Port = fallback.Port
		config.Username = fallback.Username
		config.Password = fallback.Password
		config.AutoFailover = fallback.AutoFailover
	}
	return proxyConfigs(&config)
}

func proxyConfigs(c *Config) ([]*Config, error) {
	if c == nil {
		return nil, nil
	}
	if len(c.ProxyURLs) == 0 {
		return []*Config{c}, nil
	}

	ordered := make([]string, 0, len(c.ProxyURLs))
	seen := make(map[string]struct{}, len(c.ProxyURLs))
	for _, entry := range c.ProxyURLs {
		for _, raw := range strings.Split(entry, "\n") {
			raw = strings.TrimSpace(raw)
			if raw == "" {
				continue
			}
			if _, ok := seen[raw]; ok {
				continue
			}
			seen[raw] = struct{}{}
			ordered = append(ordered, raw)
		}
	}
	if len(ordered) == 0 {
		return nil, fmt.Errorf("proxy URL pool is empty")
	}

	active := strings.TrimSpace(c.ActiveURL)
	if active != "" {
		for i, raw := range ordered {
			if raw == active {
				ordered[0], ordered[i] = ordered[i], ordered[0]
				break
			}
		}
	}

	configs := make([]*Config, 0, len(ordered))
	for _, raw := range ordered {
		proxy, err := ParseProxyURL(raw)
		if err != nil {
			return nil, err
		}
		proxy.AutoFailover = c.AutoFailover
		configs = append(configs, proxy)
	}
	return configs, nil
}

type proxyRoundTripper struct {
	transports []http.RoundTripper
	auto       bool

	mu      sync.Mutex
	current int
}

func (t *proxyRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	if len(t.transports) == 0 {
		return nil, fmt.Errorf("no proxy transport configured")
	}

	start := t.index()
	attempts := 1
	if t.auto && len(t.transports) > 1 && retryableRequest(req) {
		attempts = len(t.transports)
	}

	var lastResponse *http.Response
	var lastBody []byte
	var lastErr error
	for attempt := 0; attempt < attempts; attempt++ {
		index := (start + attempt) % len(t.transports)
		attemptReq, err := requestForAttempt(req, attempt)
		if err != nil {
			return nil, err
		}
		response, err := t.transports[index].RoundTrip(attemptReq)
		if err == nil && !retryableStatus(response.StatusCode) {
			if attempt > 0 {
				t.setIndex(index)
			}
			return response, nil
		}

		if response != nil {
			lastBody, _ = io.ReadAll(response.Body)
			response.Body.Close()
			lastResponse = response
			lastErr = nil
		} else {
			lastErr = err
		}
		t.setIndex((index + 1) % len(t.transports))
	}

	if lastResponse != nil {
		lastResponse.Body = io.NopCloser(bytes.NewReader(lastBody))
		return lastResponse, nil
	}
	return nil, lastErr
}

func (t *proxyRoundTripper) index() int {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.current
}

func (t *proxyRoundTripper) setIndex(index int) {
	t.mu.Lock()
	t.current = index % len(t.transports)
	t.mu.Unlock()
}

func retryableStatus(status int) bool {
	// A provider 403 can be caused by the current proxy exit address, so try another configured proxy.
	return status == http.StatusForbidden || status == http.StatusRequestTimeout || status == http.StatusTooManyRequests || status >= 500
}

func retryableRequest(req *http.Request) bool {
	if req.Body == nil || req.Body == http.NoBody {
		return req.Method == http.MethodGet || req.Method == http.MethodHead || req.Method == http.MethodOptions || req.Method == http.MethodPut || req.Method == http.MethodDelete || req.Method == http.MethodTrace
	}
	return req.GetBody != nil
}

func requestForAttempt(req *http.Request, attempt int) (*http.Request, error) {
	if attempt == 0 {
		return req, nil
	}
	clone := req.Clone(req.Context())
	if req.Body != nil && req.Body != http.NoBody {
		if req.GetBody == nil {
			return nil, fmt.Errorf("request body cannot be replayed for proxy failover")
		}
		body, err := req.GetBody()
		if err != nil {
			return nil, err
		}
		clone.Body = body
	}
	return clone, nil
}

// NewRotatingHTTPClient builds a client for already parsed proxy configurations.
func NewRotatingHTTPClient(_ context.Context, configs []*Config, timeout time.Duration) (*http.Client, error) {
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	if len(configs) == 0 {
		transport, err := newHTTPTransport(nil, timeout)
		if err != nil {
			return nil, err
		}
		return &http.Client{Transport: transport, Timeout: timeout}, nil
	}
	transports := make([]http.RoundTripper, 0, len(configs))
	for _, config := range configs {
		transport, err := newHTTPTransport(config, timeout)
		if err != nil {
			return nil, err
		}
		transports = append(transports, transport)
	}
	if len(transports) == 1 || !configs[0].AutoFailover {
		return &http.Client{Transport: transports[0], Timeout: timeout}, nil
	}
	return &http.Client{Transport: &proxyRoundTripper{transports: transports, auto: true}, Timeout: timeout}, nil
}

// RoundTripWithFailover executes a request against a proxy pool.
func RoundTripWithFailover(ctx context.Context, requestFactory func() (*http.Request, error), configs []*Config, timeout time.Duration) (*http.Response, error) {
	client, err := NewRotatingHTTPClient(ctx, configs, timeout)
	if err != nil {
		return nil, err
	}
	req, err := requestFactory()
	if err != nil {
		return nil, err
	}
	return client.Do(req.WithContext(ctx))
}

// NewHTTPClient never reads HTTP_PROXY/HTTPS_PROXY from the process environment.
func NewHTTPClient(_ context.Context, proxy *Config, timeout time.Duration) (*http.Client, error) {
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	configs, err := proxyConfigs(proxy)
	if err != nil {
		return nil, err
	}
	if len(configs) == 0 {
		transport, err := newHTTPTransport(nil, timeout)
		if err != nil {
			return nil, err
		}
		return &http.Client{Transport: transport, Timeout: timeout}, nil
	}

	return NewRotatingHTTPClient(context.Background(), configs, timeout)
}

func newHTTPTransport(proxy *Config, timeout time.Duration) (*http.Transport, error) {
	transport := &http.Transport{
		Proxy:                 func(*http.Request) (*url.URL, error) { return nil, nil },
		ForceAttemptHTTP2:     false,
		TLSNextProto:          map[string]func(string, *tls.Conn) http.RoundTripper{},
		DialContext:           (&net.Dialer{Timeout: 15 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		TLSHandshakeTimeout:   15 * time.Second,
		ResponseHeaderTimeout: timeout,
		IdleConnTimeout:       90 * time.Second,
	}
	if proxy != nil {
		proxyURL, err := proxy.URL()
		if err != nil {
			return nil, err
		}
		transport.Proxy = http.ProxyURL(proxyURL)
	}
	return transport, nil
}
