# 22 — Deployment и инфраструктура

## Артефакты

Tracked repo содержит base/dev/prod Docker Compose, backend/frontend Dockerfiles, nginx config, `scripts/setup.sh`, `deploy.sh`, `backup.sh`, SSL scripts и `.env.example`. Backend Docker image multi-stage, runtime `alpine`, `USER nobody`; frontend Docker uses Node 22 stages and `npm run build`, standalone output expected.

## Production model по конфигурации

`docker-compose.prod.yml` — overlay ресурсов/логирования для base stack; блоки NATS/Dragonfly/MinIO помечены optional future stack/commented. Это не подтверждает наличие сервисов в запуске. HTTPS nginx configuration находится в `https.conf.sample` и требует копирования/сертификатов; фактический SSL deployment не проверен.

## Operational concerns

- `deploy.sh` обновляет ветку и запускает `up -d --build`; health check failure выводит WARN, но скрипт затем сообщает deploy finished. Нет подтверждённого rollback gate.
- `backup.sh` создаёт gzip `pg_dump`; не обнаружены retention/offsite/encryption/restore verification в этом скрипте. WordPress branch использует fallback password; это опасный шаблон, требующий безопасной конфигурации и не должен применяться вслепую.
- App config default DB SSL mode — `disable`; production override должен быть проверен отдельно.
- Compose/secret file permissions, public port exposure, resource limits semantics и actual server hardening не проверялись runtime.
- Наличие WordPress/MySQL в base production composition не входит в доказательство app features; отдельная оценка marketing surface нужна.

## Рекомендации

Обязать readiness/health failure блокировать deploy, добавить rollback, immutable image pinning/SBOM, migration rollout plan, secret manager, explicit TLS DB mode, backup retention/encryption/restore exercise и production config validation. Проверять итоговый `docker compose config` в CI с dummy values без раскрытия секретов.