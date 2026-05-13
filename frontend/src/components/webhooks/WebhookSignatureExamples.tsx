"use client";

import { useState } from "react";

const SIGNATURE_HEADER = "X-MemoryService-Signature";

const EXAMPLES: { id: string; label: string; code: string }[] = [
  {
    id: "node",
    label: "Node.js",
    code: `import crypto from "crypto";
import express from "express";

const app = express();

/** Use the raw request body bytes — do not parse JSON before verifying. */
app.post(
  "/webhook",
  express.raw({ type: "application/json" }),
  (req, res) => {
    const secret = process.env.WEBHOOK_SECRET;
    if (!secret) {
      res.status(500).send("WEBHOOK_SECRET not set");
      return;
    }

    const signature = req.headers["x-memoryservice-signature"];
    const rawBody = req.body instanceof Buffer ? req.body : Buffer.from(req.body);

    if (!verifySignature(secret, rawBody, signature)) {
      res.status(401).send("invalid signature");
      return;
    }

    const payload = JSON.parse(rawBody.toString("utf8"));
    // Handle payload.event, payload.data, ...
    res.status(200).json({ ok: true });
  },
);

function verifySignature(
  secret: string,
  rawBody: Buffer,
  signatureHeader: string | string[] | undefined,
): boolean {
  const sig = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;
  if (!sig || typeof sig !== "string") return false;

  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  try {
    const a = Buffer.from(sig, "hex");
    const b = Buffer.from(expected, "hex");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}`,
  },
  {
    id: "python",
    label: "Python",
    code: `import hmac
import hashlib
import json
from flask import Flask, request, Response

app = Flask(__name__)
WEBHOOK_SECRET = "whs_..."  # your signing secret


@app.post("/webhook")
def webhook():
    raw = request.get_data(cache=False, as_text=False)
    sig = request.headers.get("X-MemoryService-Signature", "")
    if not sig:
        return Response("missing signature", status=401)

    expected = hmac.new(
        WEBHOOK_SECRET.encode("utf-8"),
        raw,
        hashlib.sha256,
    ).hexdigest()

    if not hmac.compare_digest(sig, expected):
        return Response("invalid signature", status=401)

    payload = json.loads(raw.decode("utf-8"))
    # payload["event"], payload.get("data"), ...
    return {"ok": True}, 200`,
  },
  {
    id: "go",
    label: "Go",
    code: `package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"os"
)

func verifyWebhook(secret string, rawBody []byte, signature string) bool {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(rawBody)
	expected := hex.EncodeToString(mac.Sum(nil))
	// Constant-time compare on hex strings of equal length
	return hmac.Equal([]byte(expected), []byte(signature))
}

func webhookHandler(w http.ResponseWriter, r *http.Request) {
	secret := os.Getenv("WEBHOOK_SECRET")
	raw, err := io.ReadAll(r.Body)
	if err != nil {
		http.Error(w, "read body", http.StatusBadRequest)
		return
	}

	sig := r.Header.Get("X-MemoryService-Signature")
	if sig == "" || !verifyWebhook(secret, raw, sig) {
		http.Error(w, "invalid signature", http.StatusUnauthorized)
		return
	}

	// json.Unmarshal(raw, &payload)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(\`{"ok":true}\`))
}`,
  },
  {
    id: "php",
    label: "PHP",
    code: `<?php
$secret = getenv('WEBHOOK_SECRET');
$raw = file_get_contents('php://input');
$sig = $_SERVER['HTTP_X_MEMORYSERVICE_SIGNATURE'] ?? '';

if ($sig === '' || $secret === '') {
    http_response_code(401);
    exit('unauthorized');
}

$expected = hash_hmac('sha256', $raw, $secret);
if (!hash_equals($expected, $sig)) {
    http_response_code(401);
    exit('invalid signature');
}

$payload = json_decode($raw, true);
// $payload['event'], $payload['data'], ...
http_response_code(200);
header('Content-Type: application/json');
echo json_encode(['ok' => true]);`,
  },
  {
    id: "ruby",
    label: "Ruby",
    code: `require 'openssl'
require 'json'
require 'rack/utils'
require 'sinatra/base'

class WebhookApp < Sinatra::Base
  post '/webhook' do
    secret = ENV.fetch('WEBHOOK_SECRET')
    raw = request.body.read
    sig = request.env['HTTP_X_MEMORYSERVICE_SIGNATURE'].to_s

    expected = OpenSSL::HMAC.hexdigest('SHA256', secret, raw)
    unless expected.bytesize == sig.bytesize && Rack::Utils.secure_compare(expected, sig)
      halt 401, 'invalid signature'
    end

    payload = JSON.parse(raw)
    # payload['event'], payload['data'], ...
    { ok: true }.to_json
  end
end`,
  },
];

export function WebhookSignatureExamples() {
  const [tab, setTab] = useState(EXAMPLES[0].id);
  const [copied, setCopied] = useState(false);
  const active = EXAMPLES.find((x) => x.id === tab) ?? EXAMPLES[0];

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(active.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="mb-5 rounded-[12px] border border-border bg-bg px-5 py-[18px]">
      <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-subtle">Verify webhook signatures</div>
      <p className="mt-2 text-[12px] leading-relaxed text-muted">
        Each delivery uses{" "}
        <strong className="font-medium text-ink">HMAC-SHA256</strong> over the <strong className="font-medium text-ink">raw</strong>{" "}
        JSON body. Compute the same digest with your signing secret and compare to the{" "}
        <code className="rounded bg-bg3 px-1 py-px font-mono text-[10px] text-muted">{SIGNATURE_HEADER}</code> header (lowercase
        hex string, no prefix). Use a constant-time comparison when possible.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2 border-b border-border pb-2">
        {EXAMPLES.map((ex) => (
          <button
            key={ex.id}
            type="button"
            onClick={() => {
              setTab(ex.id);
              setCopied(false);
            }}
            className={`rounded-md px-2.5 py-1 text-[12px] ${
              tab === ex.id
                ? "bg-bg2 font-medium text-ink"
                : "text-muted hover:bg-bg2 hover:text-ink"
            }`}
          >
            {ex.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => void copyCode()}
          className="ml-auto rounded-md border border-border2 px-2.5 py-1 text-[11px] text-muted hover:bg-bg2"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>

      <pre className="mt-3 max-h-[min(420px,55vh)] overflow-auto rounded-lg border border-border bg-bg3 p-3 font-mono text-[11px] leading-relaxed text-muted">
        {active.code}
      </pre>
    </div>
  );
}
