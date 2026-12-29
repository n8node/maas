# 09 — RAG memory

## Подтверждённая реализация

RAG ingest разбивает текст на chunks, запрашивает embeddings и сохраняет строки в `rag_chunks` с `vector(1536)`; источники отображаются в `rag_sources`. Поиск выполняется через pgvector cosine path. File ingest создаёт source, embeds batch до 32 chunks и связывает оригинал с source, если storage включен. Конкретные алгоритмические параметры следует сверять с `backend/internal/memory/service.go`, `files.go`, `vectors.go`.

Для пользовательского режима platform RAG и обработка файлов используют сохранённый platform-маршрут `embeddings`, если он настроен; иначе применяется legacy platform LLM. Выбранный маршрут не должен пропадать из-за отсутствующей/несовпадающей размерности в каталоге: текущая ширина результата фиксирована на 1536 согласно столбцу pgvector, а фактический ответ проверяется клиентом. Прокси рабочего запроса берётся из `llm_model_routing.proxy_id`, не из настройки прокси для проверок каталога. Если маршрут задан, но его клиент или прокси не удаётся создать, запрос не переключается незаметно на legacy-клиент с прямым подключением.

Для PDF и старых форматов Office распознавание текста идёт отдельным запросом по маршруту `vision_ocr` (или заданной для него резервной настройке) и должно использовать прокси именно этого маршрута. Ошибка `document extract http 403` означает отказ на `/chat/completions` на этапе извлечения текста, до векторизации; успешная проверка маршрута `embeddings` сама по себе не проверяет `vision_ocr`. Если маршрут `vision_ocr` существует, но его клиент не удалось собрать, нельзя незаметно подменять его прямым платформенным клиентом.

## Dashboard и метрики

`RAGDashboardStats` считает chunks/sources/last ingest из БД, но `queries_today` возвращает 0, `avg_topk_score` и coverage отсутствуют. `topic_cluster_count` равен source count. `ListRAGTopicClusters` генерирует один «topic» на source, title/tags из имени файла, score через `topicScore`; комментарии называют это MVP stand-in. Следовательно, это не семантическая topic modeling.

## Ограничения

- Fixed embedding dimension 1536 ограничивает BYOK embeddings model.
- Query analytics/coverage/high-confidence представлены как unavailable/null/placeholder.
- Зависимость от внешнего embedding provider и PostgreSQL extension.
- Размеры и quality/recall/latency не измерялись.
- Нет подтверждения дедупликации документов, re-embedding migration или ranking evaluation harness.

## Рекомендации

Публиковать topics как document groups, а не semantic clusters, пока нет алгоритма; реализовать явную query event aggregation, retrieval evaluation corpus и metric provenance. Любое изменение dimensions требует versioning и migration стратегии.