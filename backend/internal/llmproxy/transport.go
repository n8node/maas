package llmproxy

import (
	"context"
	"crypto/tls"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type Config struct {
	Protocol string
	Host     string
	Port     int
	Username string
	Password string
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
	u := &url.URL{Scheme: scheme, Host: net.JoinHostPort(host, fmt.Sprintf("%d", c.Port))}
	if c.Username != "" {
		u.User = url.UserPassword(c.Username, c.Password)
	}
	return u, nil
}

// NewHTTPClient never reads HTTP_PROXY/HTTPS_PROXY from the process environment.
func NewHTTPClient(_ context.Context, proxy *Config, timeout time.Duration) (*http.Client, error) {
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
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
	return &http.Client{Transport: transport, Timeout: timeout}, nil
}
