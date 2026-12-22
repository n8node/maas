# 24 — Операции и наблюдаемость

## Есть в коде

- `/health` handler проверяет версию и PostgreSQL ping с timeout 2s.
- Structured JSON `slog` backend logs, request ID, RealIP/Recoverer middleware.
- Admin usage export CSV до 90 дней, audit log, alerts endpoint и worker-status endpoint.
- Webhook delivery history и file ingest task status доступны через API.

## Ограничения

- Workers status возвращает `queues: []` и note: queues are not exposed via API in this build.
- Admin dashboard содержимое некоторых показателей является hard-coded/demo/placeholder; нельзя интерпретировать как telemetry.
- Не найдены подтверждённые Prometheus/OpenTelemetry exporters, tracing pipeline, SLO/error budget, alert delivery/incident playbook.
- Health DB ping не доказывает readiness внешних LLM/S3 или queue processing.
- Usage events не являются provider cost telemetry сами по себе.

## Рекомендации

Определить readiness/live endpoints, добавить metrics по request, DB, LLM, S3, queue age/retries/capacity, cost per provider, correlation IDs и PII-safe logs. Сделать workers dashboard отражением реальных queue leases. Создать alert thresholds и documented restore/incident runbooks.