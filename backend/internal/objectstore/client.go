package objectstore

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	s3types "github.com/aws/aws-sdk-go-v2/service/s3/types"
)

const MaxIngestFileBytes = 32 << 20

var ErrNotConfigured = errors.New("object storage is not configured")
var ErrDisabled = errors.New("object storage is disabled")

// Client reads settings from platform_settings and performs S3 operations.
type Client struct {
	pool      *pgxpool.Pool
	jwtSecret string
}

func NewClient(pool *pgxpool.Pool, jwtSecret string) *Client {
	return &Client{pool: pool, jwtSecret: jwtSecret}
}

func (c *Client) persisted(ctx context.Context) (*PersistedSettings, error) {
	p, ok, err := loadPersisted(ctx, c.pool)
	if err != nil {
		return nil, err
	}
	if !ok || p == nil {
		return nil, nil
	}
	return p, nil
}

// Resolve returns active credentials or ErrNotConfigured / ErrDisabled.
func (c *Client) Resolve(ctx context.Context) (ResolvedCredentials, error) {
	p, err := c.persisted(ctx)
	if err != nil {
		return ResolvedCredentials{}, err
	}
	if p == nil || strings.TrimSpace(p.Bucket) == "" {
		return ResolvedCredentials{}, ErrNotConfigured
	}
	if !p.Enabled {
		return ResolvedCredentials{}, ErrDisabled
	}
	secret, err := Unseal(c.jwtSecret, p.SecretSealed)
	if err != nil || strings.TrimSpace(secret) == "" {
		return ResolvedCredentials{}, fmt.Errorf("stored secret invalid or missing")
	}
	endpoint := strings.TrimSpace(p.Endpoint)
	region := strings.TrimSpace(p.Region)
	if region == "" {
		region = "us-east-1"
	}
	return ResolvedCredentials{
		Enabled:      true,
		Endpoint:     strings.TrimSuffix(endpoint, "/"),
		Bucket:       strings.TrimSpace(p.Bucket),
		Region:       region,
		AccessKey:    strings.TrimSpace(p.AccessKeyID),
		SecretKey:    secret,
		UsePathStyle: p.UsePathStyle,
	}, nil
}

// IsActive returns true when enabled and fully configured.
func (c *Client) IsActive(ctx context.Context) bool {
	r, err := c.Resolve(ctx)
	return err == nil && r.Enabled && r.Bucket != "" && r.AccessKey != ""
}

func (c *Client) s3Client(ctx context.Context) (*s3.Client, ResolvedCredentials, error) {
	r, err := c.Resolve(ctx)
	if err != nil {
		return nil, r, err
	}
	if r.AccessKey == "" {
		return nil, r, ErrNotConfigured
	}
	cfg := aws.Config{
		Region: r.Region,
		Credentials: aws.NewCredentialsCache(
			credentials.NewStaticCredentialsProvider(r.AccessKey, r.SecretKey, ""),
		),
	}
	client := s3.NewFromConfig(cfg, func(o *s3.Options) {
		if r.Endpoint != "" {
			o.BaseEndpoint = aws.String(r.Endpoint)
		}
		o.UsePathStyle = r.UsePathStyle
	})
	return client, r, nil
}

// HeadBucket verifies credentials and bucket reachability.
func (c *Client) HeadBucket(ctx context.Context) error {
	cli, r, err := c.s3Client(ctx)
	if err != nil {
		return err
	}
	_, err = cli.HeadBucket(ctx, &s3.HeadBucketInput{Bucket: aws.String(r.Bucket)})
	return err
}

// Put uploads an object (memory ingest original file).
func (c *Client) Put(ctx context.Context, objectKey, contentType string, body []byte) error {
	return c.PutReader(ctx, objectKey, contentType, int64(len(body)), bytes.NewReader(body))
}

// PutReader streams a bounded browser upload to S3 without buffering the whole
// file in application memory.
func (c *Client) PutReader(ctx context.Context, objectKey, contentType string, size int64, body io.Reader) error {
	if size < 1 || size > MaxIngestFileBytes || body == nil {
		return fmt.Errorf("invalid upload size")
	}
	cli, r, err := c.s3Client(ctx)
	if err != nil {
		return err
	}
	ct := strings.TrimSpace(contentType)
	if ct == "" {
		ct = "application/octet-stream"
	}
	_, err = cli.PutObject(ctx, &s3.PutObjectInput{
		Bucket:        aws.String(r.Bucket),
		Key:           aws.String(objectKey),
		Body:          io.NopCloser(body),
		ContentLength: aws.Int64(size),
		ContentType:   aws.String(ct),
	})
	return err
}

// DeleteKey removes one object using the single-object S3 API. Some S3-compatible
// providers implement DeleteObject more reliably than multi-object deletion.
func (c *Client) DeleteKey(ctx context.Context, key string) error {
	key = strings.TrimSpace(key)
	if key == "" {
		return nil
	}
	cli, r, err := c.s3Client(ctx)
	if err != nil {
		return err
	}
	_, err = cli.DeleteObject(ctx, &s3.DeleteObjectInput{
		Bucket: aws.String(r.Bucket),
		Key:    aws.String(key),
	})
	return err
}

func (c *Client) DeleteKeys(ctx context.Context, keys []string) error {
	if len(keys) == 0 {
		return nil
	}
	if len(keys) == 1 {
		return c.DeleteKey(ctx, keys[0])
	}
	cli, r, err := c.s3Client(ctx)
	if err != nil {
		return err
	}
	const batch = 900
	for i := 0; i < len(keys); i += batch {
		j := i + batch
		if j > len(keys) {
			j = len(keys)
		}
		slice := keys[i:j]
		objs := make([]s3types.ObjectIdentifier, 0, len(slice))
		for _, k := range slice {
			k = strings.TrimSpace(k)
			if k == "" {
				continue
			}
			objs = append(objs, s3types.ObjectIdentifier{Key: aws.String(k)})
		}
		if len(objs) == 0 {
			continue
		}
		out, err := cli.DeleteObjects(ctx, &s3.DeleteObjectsInput{
			Bucket: aws.String(r.Bucket),
			Delete: &s3types.Delete{Objects: objs, Quiet: aws.Bool(true)},
		})
		if err != nil {
			return err
		}
		if out != nil && len(out.Errors) > 0 {
			return fmt.Errorf("object storage rejected deletion of %d object(s)", len(out.Errors))
		}
	}
	return nil
}

// PurgeUserMemoryFiles removes S3 objects tracked for a user (call before hard-deleting the user row).
func (c *Client) PurgeUserMemoryFiles(ctx context.Context, userID uuid.UUID) error {
	if c == nil {
		return nil
	}
	if !c.IsActive(ctx) {
		return nil
	}
	rows, err := c.pool.Query(ctx, `SELECT object_key FROM memory_stored_files WHERE user_id = $1`, userID)
	if err != nil {
		return err
	}
	defer rows.Close()
	var keys []string
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err != nil {
			return err
		}
		if strings.TrimSpace(k) != "" {
			keys = append(keys, k)
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return c.DeleteKeys(ctx, keys)
}

// HeadObject returns size and content type.
func (c *Client) HeadObject(ctx context.Context, key string) (size int64, contentType string, err error) {
	cli, r, err := c.s3Client(ctx)
	if err != nil {
		return 0, "", err
	}
	out, err := cli.HeadObject(ctx, &s3.HeadObjectInput{
		Bucket: aws.String(r.Bucket),
		Key:    aws.String(key),
	})
	if err != nil {
		return 0, "", err
	}
	sz := aws.ToInt64(out.ContentLength)
	ct := aws.ToString(out.ContentType)
	return sz, ct, nil
}

// GetObject downloads full object (used after browser-direct upload).
func (c *Client) GetObject(ctx context.Context, key string) ([]byte, error) {
	cli, r, err := c.s3Client(ctx)
	if err != nil {
		return nil, err
	}
	out, err := cli.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(r.Bucket),
		Key:    aws.String(key),
	})
	if err != nil {
		return nil, err
	}
	defer out.Body.Close()
	return io.ReadAll(io.LimitReader(out.Body, MaxIngestFileBytes+1))
}

// PresignPut returns a URL and headers the client must send with PUT.
func (c *Client) PresignPut(ctx context.Context, objectKey, contentType string, exp time.Duration) (url string, headers map[string]string, err error) {
	cli, r, err := c.s3Client(ctx)
	if err != nil {
		return "", nil, err
	}
	pc := s3.NewPresignClient(cli)
	ct := strings.TrimSpace(contentType)
	if ct == "" {
		ct = "application/octet-stream"
	}
	out, err := pc.PresignPutObject(ctx, &s3.PutObjectInput{
		Bucket:      aws.String(r.Bucket),
		Key:         aws.String(objectKey),
		ContentType: aws.String(ct),
	}, s3.WithPresignExpires(exp))
	if err != nil {
		return "", nil, err
	}
	h := make(map[string]string)
	for k, v := range out.SignedHeader {
		// Browsers control Host and derive it from the presigned URL. Returning
		// it as a required header makes XHR reject setRequestHeader("Host", ...).
		if len(v) == 0 || strings.EqualFold(k, "host") {
			continue
		}
		h[k] = v[0]
	}
	return out.URL, h, nil
}

// PresignGet returns a time-limited URL to download an object (GET).
func (c *Client) PresignGet(ctx context.Context, objectKey string, exp time.Duration) (url string, err error) {
	cli, r, err := c.s3Client(ctx)
	if err != nil {
		return "", err
	}
	pc := s3.NewPresignClient(cli)
	out, err := pc.PresignGetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(r.Bucket),
		Key:    aws.String(strings.TrimSpace(objectKey)),
	}, s3.WithPresignExpires(exp))
	if err != nil {
		return "", err
	}
	return out.URL, nil
}

// BuildObjectKey returns a unique object key scoped to user and instance.
func BuildObjectKey(userID, instanceID uuid.UUID, filename string) string {
	return fmt.Sprintf("memory-uploads/%s/%s/%s/%s", userID.String(), instanceID.String(), uuid.New().String(), sanitizeFilename(filename))
}

// BuildUserObjectKey returns a unique object key scoped to user file library (not attached to an instance yet).
func BuildUserObjectKey(userID uuid.UUID, filename string) string {
	return fmt.Sprintf("memory-uploads/%s/library/%s/%s", userID.String(), uuid.New().String(), sanitizeFilename(filename))
}

// BuildOrganizationObjectKey returns a unique object key scoped to an
// organization-owned file library.
func BuildOrganizationObjectKey(organizationID uuid.UUID, filename string) string {
	return fmt.Sprintf("memory-uploads/organizations/%s/library/%s/%s", organizationID.String(), uuid.New().String(), sanitizeFilename(filename))
}

// ObjectKeyBelongsToOrganization verifies a client-supplied organization key.
func ObjectKeyBelongsToOrganization(organizationID uuid.UUID, objectKey string) bool {
	prefix := fmt.Sprintf("memory-uploads/organizations/%s/", organizationID.String())
	return strings.HasPrefix(strings.TrimSpace(objectKey), prefix)
}

// ObjectKeyBelongsTo verifies client-supplied key matches ownership prefix.
func ObjectKeyBelongsTo(userID, instanceID uuid.UUID, objectKey string) bool {
	prefix := fmt.Sprintf("memory-uploads/%s/%s/", userID.String(), instanceID.String())
	return strings.HasPrefix(strings.TrimSpace(objectKey), prefix)
}

// ObjectKeyBelongsToUser verifies client-supplied key belongs to the user prefix.
func ObjectKeyBelongsToUser(userID uuid.UUID, objectKey string) bool {
	prefix := fmt.Sprintf("memory-uploads/%s/", userID.String())
	return strings.HasPrefix(strings.TrimSpace(objectKey), prefix)
}

func sanitizeFilename(name string) string {
	base := name
	if i := strings.LastIndexAny(base, `/\`); i >= 0 {
		base = base[i+1:]
	}
	base = strings.TrimSpace(base)
	if base == "" || base == "." {
		return "upload.bin"
	}
	var b strings.Builder
	for _, r := range base {
		switch {
		case unicode.IsLetter(r) || unicode.IsDigit(r):
			b.WriteRune(r)
		case r == '.' || r == '-' || r == '_':
			b.WriteRune(r)
		default:
			b.WriteRune('_')
		}
	}
	s := strings.Trim(b.String(), "._-")
	if s == "" {
		return "upload.bin"
	}
	const max = 180
	if len(s) > max {
		s = s[:max]
	}
	return s
}

// GetAdminDTO returns current settings for UI.
func (c *Client) GetAdminDTO(ctx context.Context) (AdminDTO, error) {
	p, err := c.persisted(ctx)
	if err != nil {
		return AdminDTO{}, err
	}
	if p == nil {
		return AdminDTO{Enabled: false, Region: "us-east-1", UsePathStyle: true}, nil
	}
	hasSecret := strings.TrimSpace(p.SecretSealed) != ""
	return AdminDTO{
		Enabled:      p.Enabled,
		Endpoint:     p.Endpoint,
		Bucket:       p.Bucket,
		Region:       p.Region,
		AccessKeyID:  p.AccessKeyID,
		HasSecret:    hasSecret,
		UsePathStyle: p.UsePathStyle,
	}, nil
}

// PatchAdmin applies updates from superadmin; jwtSecret seals secret_access_key.
func (c *Client) PatchAdmin(ctx context.Context, patch AdminPatchDTO) error {
	cur, had, err := loadPersisted(ctx, c.pool)
	if err != nil {
		return err
	}
	if !had || cur == nil {
		cur = &PersistedSettings{Region: "us-east-1", UsePathStyle: true}
	}
	if patch.Enabled != nil {
		cur.Enabled = *patch.Enabled
	}
	if patch.Endpoint != nil {
		cur.Endpoint = strings.TrimSpace(*patch.Endpoint)
	}
	if patch.Bucket != nil {
		cur.Bucket = strings.TrimSpace(*patch.Bucket)
	}
	if patch.Region != nil {
		cur.Region = strings.TrimSpace(*patch.Region)
	}
	if patch.AccessKeyID != nil {
		cur.AccessKeyID = strings.TrimSpace(*patch.AccessKeyID)
	}
	if patch.UsePathStyle != nil {
		cur.UsePathStyle = *patch.UsePathStyle
	}
	if patch.SecretAccessKey != nil {
		s := strings.TrimSpace(*patch.SecretAccessKey)
		if s != "" {
			sealed, err := Seal(c.jwtSecret, s)
			if err != nil {
				return err
			}
			cur.SecretSealed = sealed
		}
	}
	return savePersisted(ctx, c.pool, cur)
}
