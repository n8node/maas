# 16 — Файлы и ingest pipeline

## Pipeline

Поддерживаются multipart upload и browser-direct S3-compatible upload с presigned PUT/complete flow. Размер объекта ограничивается 32 MiB в object store/file service. Для queued path создаётся строка `memory_file_ingest_tasks`, затем обработку запускает goroutine (semaphore capacity 3, timeout 20 минут); на startup `RecoverFileIngestTasks` возвращает processing в queued и запускает очередь заново. Общий UI `/tasks` опрашивает active tasks примерно раз в 3 секунды и работает как для личного, так и для организационного workspace. Задача сохраняет workspace owner и инициатора; list/get/cancel/retry используют workspace scope и серверные проверки доступа. Организационные usage events учитываются через общий ledger, а связь с task и уникальность по operation защищают от двойного списания при повторном запуске/recovery. Владелец подтвердил после production deploy, что Tasks работает в обоих типах workspace; SQL-поиск по типу памяти исправлен в commit `f4ba856` (используется `memory_instances.memory_type`).

Tasks персистентны, но workers не вынесены в отдельный процесс/broker. На нескольких backend replicas recovery/polling semantics требуют review; атомарный claim/lease между replicas в видимом обработчике не подтверждён.

## Форматы

`ExtractTextFromFile` поддерживает plain text: `.txt`, `.md`, `.markdown`, `.csv`, `.log`, `.tsv`, `.json`; HTML/HTM через простое stripping tags; DOCX через ZIP member `word/document.xml`. Legacy `.doc` и PDF прямо не поддерживаются. Ошибка default string содержит устаревший hint «try … pdf», противоречащий явному сообщению о неподдержке PDF.

## Направления ingest

`IngestFile` имеет явные ветви Wiki, RAG, Graph, Episodic, Reflective; Working не является файловым текстовым ingest. Для Graph/Episodic/Reflective результат может отличаться от RAG/Wiki, а stored original metadata зависят от активного object store.

## Риски и неизвестное

- DOCX XML читается через `io.ReadAll` из ZIP entry без видимого лимита decompressed bytes; compressed upload cap сам по себе не ограничивает распакованный размер. Возможен resource-exhaustion surface; эксплуатация не выполнялась.
- `GetObject` читает до `MaxIngestFileBytes+1`, однако `ExtractTextFromFile` может дополнительно раздувать DOCX.
- HTML stripping regex не эквивалентен полноценному parser/sanitizer; сохранённый текст передаётся retrieval/LLM, поэтому важен prompt injection threat model.
- Не подтверждены virus scanning, MIME magic validation, quotas на количество параллельных задач и retention cleanup для orphan objects.
- Errors task могут сохраняться и показываться пользователю; проверить sanitization/PII exposure.

## Рекомендации

Ограничить ZIP entry decompression/ratio/count, ограничить read/write memory и CPU, валидировать фактический формат, тестировать malformed/archive-bomb cases в sandbox. Для durable scale внедрить отдельный worker с leases/claim, retries/idempotency и метриками. Явно документировать поддержанные расширения.