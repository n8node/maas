# 23 — Надёжность и фоновые задачи

## File ingest

PostgreSQL сохраняет status/progress/result; in-process goroutine ограничены семафором capacity 3; timeout 20 минут. Startup recovery меняет все `processing` tasks в queued и заново schedule'ит queued задачи. Это полезно при single-process restart, однако orchestration не эквивалентно durable broker/worker service.

## Webhook delivery

Publisher inserts pending rows в DB; dispatcher запускает polling каждые 2 секунды и обрабатывает batch до 25. HTTP timeout 10 секунд. Retry до 4 attempts (initial + 3 retries) с возрастающим backoff 10/60/300 seconds; после failure updates delivery и consecutive failures, выключает webhook по threshold 10. Схема/код поддерживают retry history.

## Надёжностные вопросы

- Из прочитанного кода нельзя подтвердить atomic claim/locking нескольких dispatcher replicas; потенциальна повторная отправка/гонка.
- File task worker стартует через goroutine и выполняет sem acquire; shutdown hook вызываемый `WaitFileIngestWorkers` в server shutdown path не подтверждён.
- Recovery сбрасывает все processing jobs при запуске процесса; поведение при двух активных процессах требует review.
- External calls и DB transaction boundaries могут приводить к duplicate side effects; webhook signature есть, delivery semantics и consumer idempotency не документированы.
- Progress/status errors и retry exhaustion должны наблюдаться, но metrics/alerts не подтверждены.

## Рекомендации

Добавить lease/claim атомарным SQL и worker ownership, идемпотентные jobs, graceful drain, retry jitter/dead-letter/manual replay, concurrency tests, crash injection и multi-replica integration tests на disposable PostgreSQL/S3 mock.