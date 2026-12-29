# Stage 55 / F05 — теория и мини-тест: серверный контракт API

Статус: реализовано в backend и проверено E2E (см. раздел «Проверка» в конце). Frontend `src/` не изменялся — этот документ является контрактом для frontend-агента.

## 1. Область и общие правила

Преподаватель вручную создаёт материал узла `course_nodes`:
- **теорию** из блоков `heading | text | callout | example | code` (изображения, таблицы, видео, формы, вложения не поддерживаются);
- **мини-тест** из 1–5 вопросов, в каждом 2–6 вариантов и ровно один правильный.

Материал один на узел (`UNIQUE course_node_id`). Явного версионирования нет: `PUT` — полная замена содержимого с увеличением `revision`. Каждая попытка хранит неизменяемый снапшот контента, вопросов, правильных ответов, порога и наград.

Общие соглашения:
- Базовый путь `/api/v1`; JSON `Content-Type: application/json`; аутентификация — существующая сессионная cookie (как в остальных API), анонимный запрос → `401 UNAUTHENTICATED`.
- Ошибка всегда в формате `{"error":{"code":"<CODE>","message":"<текст>"}}` (существующий обработчик `HttpError`).
- Невалидный JSON в теле → `400 INVALID_JSON`; тело больше лимита → `413 PAYLOAD_TOO_LARGE` (общий `readJson`).
- Невалидная схема тела → `400 VALIDATION_ERROR` (сообщение содержит пути полей).
- Неизвестные поля в теле запрещены (`.strict()`) → `400 VALIDATION_ERROR`.
- Неверный HTTP-метод на существующем маршруте → `405 METHOD_NOT_ALLOWED`.
- `courseId`/`nodeId`/`attemptId` в пути, не являющиеся UUID → `404 NOT_FOUND` (для попыток — `ATTEMPT_NOT_FOUND` для `attemptId`); `studentId=not-a-uuid` в query → `400 VALIDATION_ERROR`.
- Заголовок `x-idempotency-key` теорией **не используется**: идемпотентность обеспечивается естественными ключами (см. разделы «Ответы», «Старт попытки», «Прогресс»).

### 1.1. Права доступа

| Кто | Что может | Отказ |
|---|---|---|
| Аноним | ничего | `401 UNAUTHENTICATED` на любом theory-маршруте |
| Преподаватель-владелец курса (`courses.teacher_id`) | GET/PUT материала узла, GET истории попыток материала (все ученики или `?studentId=`) | — |
| Другой преподаватель (или роль не `teacher`) | — | `403 FORBIDDEN` на `/api/v1/me/...` (роль), `404 NOT_FOUND` на `/api/v1/courses/...` (чужие курсы/узлы не раскрываются) |
| Ученик с ролью `student` | только свои маршруты `/api/v1/me/courses/:courseId/...` | на teacher-маршрутах `403 FORBIDDEN` |
| Ученик, курс не назначен / не активен / узел не из курса | — | `404 NOT_FOUND` (ученик не различает «чужой» и «несуществующий» курс) |
| Ученик в чужой попытке | — | `404 ATTEMPT_NOT_FOUND` (попытка другого ученика или другого узла) |

Ученик никогда не получает `isCorrect`, `correctOptionId`, `explanation` вопросов до проверки: в `GET theory` вопросы отдаются как `{id,position,prompt,options:[{id,position,text}]}`, а раскрытые поля появляются только в `answers` уже отвеченных вопросов и в истории. Teacher-эндпоинты отдают правильные ответы и объяснения.

## 2. Модель данных

Миграция: `backend/src/db/migrations/023_learning_theory.sql` (после `022_lesson_course_link.sql`).

| Таблица | Назначение и ключевые ограничения |
|---|---|
| `learning_theory_materials` | `id uuid PK`, `course_node_id uuid NOT NULL UNIQUE REFERENCES course_nodes ON DELETE CASCADE`, `title`, `blocks jsonb`, `sections jsonb`, `threshold_percent int DEFAULT 70 CHECK 1..100`, `required_for_progression bool DEFAULT true`, `is_published bool DEFAULT true`, `reward_coins int DEFAULT 10`, `reward_xp int DEFAULT 10`, `revision int DEFAULT 1`, `created_at`, `updated_at`. Триггер `learning_theory_materials_validate` проверяет структуру `blocks`/`sections`. |
| `learning_theory_questions` | `id uuid PK`, `material_id → materials ON DELETE CASCADE`, `position int CHECK 1..5`, `prompt` (непустой, ≤2000), `explanation` (≤5000), `UNIQUE(material_id,position)`. Отложенный constraint-триггер `learning_theory_questions_complete`: у существующего материала 1–5 вопросов с непрерывными позициями 1..n. |
| `learning_theory_options` | `id uuid PK`, `question_id → questions ON DELETE CASCADE`, `position int CHECK 1..6`, `text` (непустой, ≤1000), `is_correct bool`, `UNIQUE(question_id,position)`, частичный уникальный индекс `learning_theory_options_one_correct (question_id) WHERE is_correct`. Отложенный триггер `learning_theory_options_valid`: 2–6 вариантов, ровно один правильный, позиции 1..n. |
| `learning_theory_attempts` | `id uuid PK`, `material_id → materials ON DELETE RESTRICT`, `course_node_id → course_nodes ON DELETE RESTRICT`, `student_id → student_profiles ON DELETE RESTRICT`, `attempt_number int`, `status in ('in_progress','passed','failed')`, `score`, `question_count 1..5`, `threshold_percent`, `pass_score` (`CHECK pass_score = CEIL(threshold_percent::numeric*question_count/100)`), `score_percent`, `content_snapshot jsonb` (титул, блоки, разделы), `questions_snapshot jsonb` (вопросы, варианты, `isCorrect`, `correctOptionId`, `explanation`), `reward_coins`, `reward_xp`, `reward_granted`, `started_at`, `completed_at`, `updated_at`. `UNIQUE(student_id,material_id,attempt_number)`, частичный уникальный индекс `learning_theory_attempts_one_active (student_id,material_id) WHERE status='in_progress'`. Триггер `learning_theory_attempts_immutable`: запрещает `DELETE`, изменение снапшотов, порогов, наград, владельца, номера, `started_at`, а также смену терминального статуса (`passed`/`failed`); разрешены только `score`, `score_percent`, `status` из `in_progress`, `reward_granted`, `completed_at`, `updated_at`. |
| `learning_theory_answers` | `id uuid PK`, `attempt_id → attempts ON DELETE RESTRICT`, `question_id`, `selected_option_id`, `is_correct`, `correct_option_id`, `explanation`, `answered_at`, `UNIQUE(attempt_id,question_id)`. Триггер `learning_theory_answers_grade` (BEFORE INSERT) берёт вопрос из снапшота попытки, проверяет, что попытка `in_progress`, вариант принадлежит вопросу, и сам вычисляет `is_correct`, `correct_option_id`, `explanation`; вставка запрещена, если отвечены все вопросы. Триггер `learning_theory_answers_immutable`: ответы append-only (UPDATE/DELETE запрещены). |
| `learning_theory_progress` | `student_id`, `material_id → materials ON DELETE CASCADE`, `section_id text`, `studied_at`, `PRIMARY KEY(student_id,material_id,section_id)`. Отметки изучения теории не связаны с попытками и не влияют на завершение урока. |

Дополнительно миграция расширяет CHECK источника наград `learning_reward_transactions_source_check`, добавляя `'theory_test'` (существующие значения сохранены).

## 3. Валидация материала (teacher PUT)

Тело `PUT` (все поля, кроме `blocks` и `questions`, необязательны):

| Поле | Тип / ограничения | По умолчанию |
|---|---|---|
| `title` | строка ≤200, необязательна; пустая/пробельная строка допустима (становится `""`) | `""` |
| `blocks` | массив 1..100 блоков (см. ниже) | — |
| `sections` | массив 1..50 разделов `{id,title,blockIds}`; если не передан или пустой массив — строится один раздел `{id:"section-1",title: title || "Теория",blockIds:[все блоки в порядке blocks]}` | авто |
| `questions` | массив 1..5 вопросов (см. ниже) | — |
| `thresholdPercent` | целое 1..100 | `70` |
| `requiredForProgression` | boolean | `true` |
| `isPublished` | boolean | `true` |
| `rewardCoins` | целое 0..1 000 000 000 | `10` |
| `rewardXp` | целое 0..1 000 000 000 | `10` |
| `expectedRevision` | целое ≥0; только для PUT, не хранится | нет проверки (last-write-wins) |

**Блоки** (strict-объекты, у всех `id` — `^[A-Za-z0-9_-]{1,64}$`, уникальны в материале; `type` — одно из значений; лишние поля запрещены):

| `type` | Поля | Лимиты текста |
|---|---|---|
| `heading` | `id,type,text` | `text` 1..300 |
| `text` | `id,type,text` | `text` 1..20000 |
| `callout` | `id,type,title?,text` | `title` 1..200 (необязателен, если передан — непустой), `text` 1..5000 |
| `example` | `id,type,title?,text` | `title` 1..200, `text` 1..20000 |
| `code` | `id,type,title?,language,code` | `title` 1..200, `language`: `^[A-Za-z0-9_+#.-]{1,40}$`, `code` 1..20000 |

Все тексты (`title`, `text`, `code`) санитизируются: `\r\n`/`\r` → `\n`, затем `trim`; запрещены управляющие символы `[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]` (табуляция и переводы строк допустимы); после санитизации текст не может быть пустым; длина проверяется до и после (`max`). `language` тоже `trim`, но не может быть пустым.

**Разделы** (если переданы явно): `id` — тот же формат, уникальны; `title` — 1..200 после санитизации; `blockIds` — непустой массив (до 100) существующих id блоков. Каждый блок должен входить **ровно в один** раздел; каждый раздел содержит ≥1 блок; неучтённые блоки и повторы → `400 VALIDATION_ERROR`.

**Вопросы** (strict): `{prompt: string 1..2000 после санитизации, explanation?: string ≤5000 (та же санитизация; пустая строка допустима), options: [{text: string 1..1000 после санитизации, isCorrect?: boolean}]}`. `options` — 2..6; `isCorrect === true` ровно у одного варианта (отсутствие `isCorrect` = `false`; два или ноль правильных → `400 VALIDATION_ERROR`). Тексты вариантов не обязаны быть уникальными. `explanation` по умолчанию `""`.

Баллы: `questionCount = questions.length`, `maxScore = questionCount`, `passScore = Math.ceil(thresholdPercent * questionCount / 100)`.
Примеры: 70% и 5 вопросов → 4; 70% и 3 → 3; 60% и 3 → 2; 70% и 1 → 1; 100% и 2 → 2; 30% и 3 → 1. `scorePercent = Math.round(score * 100 / questionCount)` (только у завершённой попытки).

## 4. Teacher API

### 4.1. `GET /api/v1/courses/:courseId/nodes/:nodeId/theory`

Только владелец курса. Ответ `200`:
```json
{ "courseId": "...", "nodeId": "...", "material": TeacherMaterial | null }
```
`material: null`, если материала ещё нет. Чужой курс/узел или несуществующий → `404 NOT_FOUND`.

**`TeacherMaterial`**:
```json
{
  "id": "uuid", "courseId": "uuid", "nodeId": "uuid",
  "title": "строка", "blocks": [ ... ], "sections": [ {"id":"...","title":"...","blockIds":["..."]} ],
  "questions": [
    { "id": "uuid", "position": 1, "prompt": "...", "explanation": "...",
      "options": [ {"id":"uuid","position":1,"text":"...","isCorrect":true} ],
      "correctOptionId": "uuid" }
  ],
  "thresholdPercent": 70, "passScore": 3, "questionCount": 5, "maxScore": 5,
  "requiredForProgression": true, "isPublished": true,
  "rewardCoins": 10, "rewardXp": 10, "revision": 1,
  "createdAt": "ISO", "updatedAt": "ISO"
}
```
`blocks`/`sections` в ответе — уже нормализованные (LF, trim, канонический порядок ключей); вопросы и варианты отсортированы по `position`.

### 4.2. `PUT /api/v1/courses/:courseId/nodes/:nodeId/theory`

Только владелец курса. Тело — раздел 3. Ответ `200`: `{ "material": TeacherMaterial, "replayed": false }`.

Семантика:
- Создание: `revision = 1`; обновление: `revision = revision + 1`, `id` материала и `course_id`/`node_id` сохраняются, `createdAt` не меняется, `updatedAt = now()`. Опции, не переданные в PUT, сбрасываются на значения по умолчанию (PUT — полная замена).
- `expectedRevision`: если передан и не равен текущей ревизии (для ещё не созданного материала — `0`) → `409 VERSION_CONFLICT`, ничего не меняется. Без `expectedRevision` — last-write-wins. PUT сериализуются advisory-lock’ом по узлу.
- **Вопросы и варианты пересоздаются при каждом PUT с новыми UUID** (старые id вопросов/вариантов удаляются из материала). Уже начатые и завершённые попытки хранят старые id в снапшоте и продолжают работать со старыми id; новый материал имеет новые id. Frontend не должен переиспользовать id вопросов между PUT.
- Материал с попытками нельзя удалить каскадом (RESTRICT на попытках); DELETE-эндпоинта для материала нет.
- Ошибки: `400 VALIDATION_ERROR` (схема, ровно один правильный, 1–5 вопросов, разделы покрывают блоки и т.п.), `404 NOT_FOUND` (чужой/несуществующий узел), `409 VERSION_CONFLICT`.

### 4.3. `GET /api/v1/courses/:courseId/nodes/:nodeId/theory/attempts[?studentId=<uuid>]`

Только владелец курса. `studentId` — необязательный фильтр; пустой `studentId=` трактуется как отсутствие фильтра; невалидный UUID → `400 VALIDATION_ERROR`.

Ответ `200`:
```json
{ "courseId": "...", "nodeId": "...", "materialId": "uuid" | null, "attempts": [ TeacherAttempt, ... ] }
```
Нет материала → `materialId: null, attempts: []`. Без фильтра — все попытки материала всех учеников (включая уже отчисленных/не назначенных сейчас), с фильтром — только этого ученика. Сортировка: `started_at DESC, attempt_number DESC` (новые первыми). Пагинации нет.

**`TeacherAttempt`** = `AttemptSummary` (см. 5.6) + `studentName: string` + `answers: RevealedAnswer[]` (см. 5.5; только данные из снапшота попытки, сортировка по позиции вопроса в попытке; у незавершённой попытки — только уже отвеченные вопросы).

## 5. Student API

Все маршруты — только для роли `student`, только для назначенного активного курса (`course_assignments`, `courses.is_active`), иначе `404 NOT_FOUND` (роль не `student` → `403 FORBIDDEN`). Ученик всегда оперирует только своим `student_profile` и только своими попытками.

### 5.1. `GET /api/v1/me/courses/:courseId/nodes/:nodeId/theory` → `200 StudentTheory`

```json
{
  "courseId": "uuid", "nodeId": "uuid", "materialId": "uuid",
  "content": { "title": "строка", "blocks": [ ... ], "sections": [ {"id":"...","title":"...","blockIds":["..."]} ] },
  "questions": [ {"id":"uuid","position":1,"prompt":"...","options":[{"id":"uuid","position":1,"text":"..."}]} ],
  "material": {
    "id":"uuid", "revision": 3, "title":"...", "isPublished": true, "requiredForProgression": true,
    "thresholdPercent": 60, "passScore": 2, "questionCount": 3, "maxScore": 3,
    "rewardCoins": 25, "rewardXp": 15, "canStart": true, "updatedAt": "ISO"
  },
  "progress": { "studiedSectionIds": ["..."], "studiedCount": 1, "totalSections": 3, "percent": 33, "complete": false,
                "sections": [ {"id":"...","title":"...","studied":true,"studiedAt":"ISO"|null} ] },
  "test": { "requiredForProgression": true, "isPublished": true, "gating": true, "passed": false, "passedAt": null,
            "attemptsCount": 0, "bestScore": null, "lastAttempt": AttemptSummary | null },
  "activeAttempt": ActiveAttempt | null
}
```
`StudentQuestion` = `{id,position,prompt,options:[{id,position,text}]}` — **без** `isCorrect`, `correctOptionId`, `explanation`.

Выбор источника данных (сервер, по порядку):
1. **`active`** — у ученика есть попытка в статусе `in_progress` по материалу: `content`, `questions`, `progress.sections`, а также `material.thresholdPercent/passScore/questionCount/maxScore/rewardCoins/rewardXp` берутся из снапшота этой попытки (исходный материал, даже если преподаватель уже изменил или снял с публикации); `material.revision`, `updatedAt`, `isPublished`, `requiredForProgression` — из текущей записи материала. `activeAttempt` заполнен. `canStart: true`.
2. **`current`** — активной попытки нет, материал опубликован: всё из текущего материала; `material.canStart: true`; `activeAttempt: null`.
3. **`snapshot`** — активной попытки нет, материал снят с публикации, но попытки есть: `content`/`questions`/`progress.sections`/порог/награды — из снапшота **последней по номеру** попытки; `material.isPublished=false`, `requiredForProgression=false`, `gating=false`, `canStart=false`, `passed`/`attemptsCount`/`bestScore`/`lastAttempt` — по фактической истории; `material.revision`, `updatedAt` — из текущей записи. Режим только для чтения: `POST attempts` → `409 THEORY_NOT_PUBLISHED`.
4. Иначе — `404 THEORY_NOT_FOUND`: материала нет, либо материал не опубликован и попыток нет (черновик ученику не виден).

`test`:
- `gating = isPublished && requiredForProgression` (в режиме `snapshot` оба флага false → `gating=false`);
- `passed = true`, если есть **хотя бы одна** попытка в статусе `passed`; `passedAt = completedAt` первой успешной (по возрастанию `attempt_number`); повторные провалы после успеха `passed` не сбрасывают;
- `attemptsCount` — все попытки, включая `in_progress`; `bestScore` — максимум `score` среди завершённых (`passed`/`failed`), `null` если завершённых нет; `lastAttempt` — попытка с максимальным `attempt_number` (или `null`).

`ActiveAttempt`:
```json
{ "id":"uuid", "attemptNumber": 4, "status":"in_progress", "startedAt":"ISO",
  "thresholdPercent":60, "passScore":2, "questionCount":3, "maxScore":3,
  "rewardCoins":25, "rewardXp":15, "answeredCount":1,
  "questions":[ {"id":"uuid","position":1,"prompt":"...","options":[{"id":"uuid","position":1,"text":"..."}]} ],
  "answers":[ RevealedAnswer ] }
```
`questions` — вопросы попытки (снапшот), без правильных ответов; `answers` — уже отвеченные вопросы, раскрытые (см. 5.5): `correctOptionId`/`explanation` допустимы только здесь и только для отвеченных вопросов. `answeredCount = answers.length`.

### 5.2. `POST /api/v1/me/courses/:courseId/nodes/:nodeId/theory/attempts`

Тело не требуется. Старт новой попытки или возобновление активной. Advisory-lock `theory-attempt:<studentId>:<materialId>`, в транзакции.

- Есть `in_progress`-попытка → `200 { "attempt": ActiveAttempt, "resumed": true }` (она же, даже если материал успел измениться или быть снят с публикации).
- Иначе: материал не найден → `404 THEORY_NOT_FOUND`; материал не опубликован → `409 THEORY_NOT_PUBLISHED`; (защитно) число вопросов вне 1..5 → `422 THEORY_INVALID`.
- Создаётся попытка № (`max(attempt_number)+1`), `201 { "attempt": ActiveAttempt, "resumed": false }`; в `questions_snapshot` сохраняются тексты, варианты, правильные ответы и объяснения; в `content_snapshot` — `{title,blocks,sections}`; порог, `passScore`, `rewardCoins`, `rewardXp` — из текущего материала. Ограничения: одна активная попытка на (ученик, материал); номера попыток уникальны и не переиспользуются. Повторные/параллельные старты не создают дубликатов. Завершённые попытки на возобновление не влияют — каждый новый POST после завершения создаёт следующую попытку (количество не ограничено, в т.ч. после успеха).

### 5.3. `POST /api/v1/me/courses/:courseId/nodes/:nodeId/theory/attempts/:attemptId/answers`

Тело strict: `{ "questionId": "<uuid>", "optionId": "<uuid>" }`. Транзакция с `SELECT ... FOR UPDATE` попытки.

Порядок проверок и ошибки:
1. Курс/узел недоступны ученику → `404 NOT_FOUND`; нет материала — не важно, попытка проверяется по id.
2. Тело не по схеме → `400 VALIDATION_ERROR`.
3. Попытка не существует, принадлежит другому ученику или другому узлу → `404 ATTEMPT_NOT_FOUND`.
4. `questionId` не из снапшота этой попытки → `404 QUESTION_NOT_FOUND` (в т.ч. id вопросов старой/новой редакции материала).
5. `optionId` не принадлежит этому вопросу (вариант другого вопроса, старой редакции и т.п.) → `400 INVALID_OPTION`.
6. На вопрос уже есть ответ:
   - тот же `optionId` → `200`, идемпотентный повтор: `answer.replayed = true`, `answeredAt` исходный, новых строк в БД и наград нет; `progress`/`result` отражают текущее состояние попытки (для завершённой — итог; см. ниже);
   - другой `optionId` → `409 ANSWER_ALREADY_SUBMITTED` (изменить ответ нельзя).
7. Попытка завершена, а вопрос не отвечен → `409 ATTEMPT_FINISHED` (штатно недостижимо: попытка завершается только после ответов на все вопросы).
8. Иначе ответ вставляется (ровно одна строка на `(attempt_id, question_id)`), `is_correct = (optionId === correctOptionId)`; вызывающий код оценки не передаёт — триггер БД сам берёт истину из снапшота.

Ответ `200`:
```json
{
  "answer": { "questionId":"uuid", "selectedOptionId":"uuid", "correct": true,
              "correctOptionId":"uuid", "explanation":"...", "answeredAt":"ISO", "replayed": false },
  "progress": { "answeredCount": 1, "questionCount": 3, "score": 1, "status": "in_progress",
                "finished": false, "passed": false, "passScore": 2, "thresholdPercent": 60 },
  "result": null
}
```
- `answer` содержит результат проверки **только этого отвеченного вопроса**: `correct`, `correctOptionId` (правильный вариант вопроса), `explanation` (объяснение вопроса из снапшота; может быть `""`). Текстов выбранного/правильного варианта в `answer` нет (клиент находит их по id в `questions` попытки).
- Пока отвечены не все вопросы: `progress.status = "in_progress"`, `finished=false`, `passed=false` (даже если `score >= passScore` уже достигнут), `result = null`; награда не начисляется. `score` инкрементально сохраняется в попытке.
- **Попытка завершается только ответом на последний (по счёту) вопрос.** Тогда в той же транзакции: `status = (score >= passScore ? "passed" : "failed")`, `scorePercent = Math.round(score*100/questionCount)`, `completedAt = now()`; при `passed` — начисление награды (см. 5.4); `result`:
```json
{ "finished": true, "status": "passed", "passed": true, "score": 2, "maxScore": 3,
  "passScore": 2, "thresholdPercent": 60, "scorePercent": 67,
  "reward": { "coins": 25, "xp": 15, "granted": true, "alreadyGranted": false } }
```
Для `failed`: `status:"failed"`, `passed:false`, `reward:{ "coins":0, "xp":0, "granted":false, "alreadyGranted":false }`.
- Повтор уже принятого ответа на завершённой попытке (`replayed=true`): `progress.finished=true`, `passed = (status==="passed")`, `progress.score = итоговый score`; `result` — та же форма итога; для `passed`-попытки `reward = {coins: rewardCoins из снапшота, xp: rewardXp из снапшота, granted: reward_granted этой попытки, alreadyGranted: true}`; для `failed` — нули.

### 5.4. Награда (XP/монеты)

- Настраивается на материале: `rewardCoins`, `rewardXp` (целые 0..1e9, по умолчанию 10/10). Значения фиксируются в снапшоте попытки при старте: изменение материала не меняет награду уже начатой/завершённой попытки; новая попытка получает новые значения.
- Начисление — только в транзакции ответа на последний вопрос, только при `status="passed"`, через существующий `awardPair` (`learning_reward_transactions` + ledger): `source = "theory_test"`, `sourceId = materialId` (id материала стабилен между ревизиями), `tier = null`, `reason = "Награда за тест по материалу «<title>»"` (≤500; title из снапшота, ≤100, либо «Без названия»), суммы — `coins/xp` из снапшота. Ключи идемпотентности ledger — существующие (`theory_test|materialId|studentId|coins|xp`), дополнительно advisory-lock `rewards:<studentId>`.
- Награда начисляется **один раз за первое успешное прохождение материала**: повторные успешные попытки (включая после изменения материала с другими `rewardCoins/rewardXp`) дают `reward.granted=false, alreadyGranted=true`, в ledger новых строк нет. В `AttemptSummary.rewardGranted` — только факт начисления именно этой попыткой (`passed && granted`); у второй успешной попытки `rewardGranted=false`, но `passed=true`.
- Провал награды не даёт. Если ответ не последний — награды ещё нет.
- Frontend: в существующей карте человекочитаемых названий источников наград (компонент `CloudRewards`) нужно добавить `theory_test` (например, «Тест по теории»); backend значение уже пишет.

### 5.5. `RevealedAnswer`

Используется в `ActiveAttempt.answers`, в `POST answers` (в сокращённом виде, см. 5.3), в истории ученика и преподавателя:
```json
{ "questionId":"uuid", "questionPosition": 1, "prompt":"...",
  "selectedOptionId":"uuid", "selectedOptionText":"...",
  "correctOptionId":"uuid", "correctOptionText":"...",
  "correct": false, "explanation":"...", "answeredAt":"ISO" }
```
Всё берётся из снапшота попытки (тексты — исходные, даже если материал уже изменён). Раскрывается только для уже отвеченных вопросов.

### 5.6. `AttemptSummary` и история

**`AttemptSummary`** (используется в `test.lastAttempt`, в элементах `attempts` историй, в основе teacher-элементов):
```json
{ "id":"uuid", "materialId":"uuid", "courseNodeId":"uuid", "studentId":"uuid", "attemptNumber": 2,
  "status":"passed", "score": 2, "maxScore": 3, "passScore": 2, "thresholdPercent": 60,
  "scorePercent": 67, "passed": true, "rewardGranted": true, "rewardCoins": 25, "rewardXp": 15,
  "startedAt":"ISO", "completedAt":"ISO", "updatedAt":"ISO" }
```
`rewardCoins/rewardXp` — значения из снапшота попытки (потенциальная награда), а не факт начисления; факт — `rewardGranted`. У `in_progress`: `scorePercent=null`, `completedAt=null`, `passed=false`, `rewardGranted=false`; `score` — текущий счёт.

**`GET /api/v1/me/courses/:courseId/nodes/:nodeId/theory/attempts`** — история только своих попыток. `200`:
```json
{ "courseId":"uuid", "nodeId":"uuid", "materialId":"uuid", "attempts":[ { ...AttemptSummary, "answers":[ RevealedAnswer ] } ] }
```
Сортировка `started_at DESC, attempt_number DESC`; `answers` — по позиции вопроса. Нет материала → `404 THEORY_NOT_FOUND`; материал не опубликован и попыток нет → `404 THEORY_NOT_FOUND` (черновик); опубликованный материал без попыток → `200 attempts: []`; снятый с публикации материал с попытками → `200` (история на снапшотах). История сохраняется полностью, ничего не перезаписывается и не удаляется.

### 5.7. `POST /api/v1/me/courses/:courseId/nodes/:nodeId/theory/progress`

Отметка раздела теории как изученного. Тело strict — **ровно одно** из полей:
- `{ "sectionId": "<id раздела>" }` — отметить раздел;
- `{ "blockId": "<id блока>" }` — отметить раздел, содержащий блок (удобно для кнопки у блока/в конце раздела).

Проверки: курс/узел → `404 NOT_FOUND`; нет материала → `404 THEORY_NOT_FOUND`; выбирается система разделов: если есть активная попытка — разделы её снапшота, иначе (активной нет) — разделы текущего опубликованного материала; если материала нет в published и активной попытки нет → `409 THEORY_NOT_PUBLISHED`; `sectionId` не найден → `404 SECTION_NOT_FOUND`; `blockId` не найден → `404 BLOCK_NOT_FOUND`; оба поля или ни одного / лишнее поле → `400 VALIDATION_ERROR`.

Ответ `200`: `{ "sectionId": "<id раздела>", "alreadyStudied": false, "progress": Progress }`, где `Progress` — та же форма, что `progress` в 5.1 (`studiedSectionIds`, `studiedCount`, `totalSections`, `percent = Math.round(studiedCount*100/totalSections)`, `complete`, `sections:[{id,title,studied,studiedAt}]`). Повторная отметка того же раздела идемпотентна: `alreadyStudied: true`, `studiedAt` не меняется, дубликатов нет. Снять отметку нельзя (API только добавляет).

Хранение: `(student_id, material_id, section_id)` — отдельно от попыток и от `course_node_progress`. Прогресс не зависит от того, пройден ли тест; тест не зависит от прогресса. При изменении структуры разделов старые отметки остаются в БД, но показываются только разделы с совпадающими `sectionId`: после переименования разделов (`s-1` → `sec-1`) старые отметки не видны (`studiedSectionIds: []`), новые отметки добавляются рядом; при сохранении тех же `sectionId` — сохраняются.

## 6. Влияние на существующий поток курса

Изменения в `backend/src/courses/service.ts` (подключение — `backend/src/server.ts`, `handleTheoryRequest` вызывается **до** `handleCoursesRequest`).

### 6.1. `studentCourseView` (используется в `GET /api/v1/me/courses/:courseId`, `GET /api/v1/me/courses`, `GET /api/v1/courses/:courseId/students/:studentId/...` и т.п.)

- Для каждого узла, у которого есть материал, в объект узла добавляется поле `theory`:
```json
{ "materialId":"uuid", "isPublished": true, "requiredForProgression": true, "testPassed": false,
  "passedAt": null, "attemptsCount": 0, "gatingActive": true }
```
(`gatingActive = isPublished && requiredForProgression`; `testPassed` — есть ли у этого ученика успешная попытка по материалу; `passedAt` — `completedAt` первой успешной; `attemptsCount` — все попытки ученика по материалу). У узлов без материала поля `theory` **нет** — форма ответа для старых курсов не изменилась. Содержимое теории/вопросы в `studentCourseView` не отдаются.
- Статусы: узел `completed`, если прогресс узла `completed`; иначе `locked`, если не выполнены условия: все предшествующие узлы `completed`, уровень ≥ `requiredLevel`, **и для каждого предшествующего узла, у которого `gatingActive=true`, у ученика есть успешная попытка**; иначе `in_progress` (если прогресс уже начат) или `available`.
- Гейтинг не откатывает уже начатые/завершённые узлы: `in_progress`/`completed` сохраняются даже при непройденном тесте (например, если преподаватель подтвердил урок до теста или материал опубликовали позже). Он влияет на ещё не начатые узлы (`available` → `locked`). Узлы с пустым списком предпосылок не гейтятся (гейт срабатывает только по предшественникам).
- Материал в черновике (`isPublished=false`) или с `requiredForProgression=false` не гейтит (`gatingActive=false`).

### 6.2. `startNode` (`POST /api/v1/me/courses/:courseId/nodes/:nodeId/start`)

- Узел `available` → как раньше: создаёт `course_node_progress(...,'in_progress')`, `200 {node}`; `in_progress`/`completed` → `200 {node}` без изменений.
- Узел `locked`: если все предшествующие узлы `completed` и уровень достаточен, но не хватает успешной попытки обязательного теста предшественника → `409 THEORY_TEST_REQUIRED` («Сначала пройдите обязательный тест предшествующего узла»). Если не выполнены академические условия (предшественники не завершены или уровень мал) → как раньше `409 NODE_LOCKED`. Ошибка откатывает транзакцию: прогресс узла и запись идемпотентности не создаются.
- Повторный `start` с тем же `x-idempotency-key` работает как раньше (тело ответа — `{node}` без новых полей).

### 6.3. Завершение урока

Прохождение теста **само по себе не завершает урок** и не меняет `course_node_progress`: после `passed` узел остаётся `in_progress` (или `available`), `completedCount` не растёт. Урок по-прежнему завершает преподаватель существующим маршрутом (`PUT /api/v1/courses/:courseId/students/:studentId/progress/:nodeId` с `{status:"completed"}` и т.п.); только после этого узел становится `completed`, а зависимый узел — `available` (при пройденном обязательном тесте). Преподаватель может подтвердить урок и до прохождения теста — тогда зависимый узел остаётся `locked`, а `startNode` вернёт `THEORY_TEST_REQUIRED`, пока ученик не пройдёт тест.

## 7. Сводка ошибок теории

| HTTP | `error.code` | Когда |
|---|---|---|
| 400 | `VALIDATION_ERROR` | невалидное тело/схема; не ровно один правильный; вопросов вне 1–5; вариантов вне 2–6; пустые/длинные тексты; плохой `language`; разделы не покрывают блоки; лишние поля; невалидный `studentId` в query; `optionId` не от этого вопроса (`INVALID_OPTION` — отдельный код, см. ниже) |
| 400 | `INVALID_OPTION` | `optionId` не относится к указанному вопросу попытки |
| 401 | `UNAUTHENTICATED` | нет/невалидна сессия |
| 403 | `FORBIDDEN` | роль не соответствует маршруту (ученик на teacher-маршруте, преподаватель на student-маршруте) |
| 404 | `NOT_FOUND` | чужой/несуществующий курс, узел, профиль ученика; несуществующий путь `/theory/...` |
| 404 | `THEORY_NOT_FOUND` | у узла нет материала; черновик без попыток (ученик); нет материала для истории/старта/прогресса |
| 404 | `ATTEMPT_NOT_FOUND` | попытка не существует, чужая или относится к другому узлу |
| 404 | `QUESTION_NOT_FOUND` | `questionId` не из снапшота этой попытки |
| 404 | `SECTION_NOT_FOUND` / `BLOCK_NOT_FOUND` | отметка прогресса по отсутствующему разделу/блоку в актуальной для ученика структуре |
| 405 | `METHOD_NOT_ALLOWED` | неподдерживаемый метод на существующем theory-маршруте |
| 409 | `VERSION_CONFLICT` | `expectedRevision` в teacher PUT не совпал с текущей ревизией |
| 409 | `THEORY_NOT_PUBLISHED` | старт попытки/отметка прогресса по неопубликованному материалу без активной попытки |
| 409 | `ANSWER_ALREADY_SUBMITTED` | повторный ответ на вопрос с другим `optionId` |
| 409 | `ATTEMPT_FINISHED` | попытка завершена, а вопрос не отвечен |
| 409 | `THEORY_TEST_REQUIRED` | `startNode`: все предшественники завершены и уровень достаточен, но обязательный тест предшественника не пройден |
| 409 | `NODE_LOCKED` | `startNode`: не завершены предшественники или недостаточен уровень (как раньше) |
| 413 | `PAYLOAD_TOO_LARGE` | тело больше лимита общего `readJson` |
| 422 | `THEORY_INVALID` | защитная проверка старта: в текущем материале не 1–5 вопросов (недостижимо через API) |

## 8. Рекомендации frontend-агенту

- Маршруты ученика — `/api/v1/me/courses/...`; teacher-маршруты — `/api/v1/courses/...` (как в существующих вызовах); cookie-сессия с `credentials: "include"` (как в остальном приложении).
- Экран теории: рендер `content.blocks` по `type`; `code` — блок с заголовком/языком и кнопкой «Копировать» (копирование — на frontend, API отдаёт `code` и `language`); `callout` — важный блок; `example` — пример. Разделы — `content.sections`, у каждого раздела кнопка/чекбокс «Изучено» → `POST .../theory/progress {sectionId}` (или `{blockId}` для блока); состояние из `progress.sections[].studied`.
- Мини-тест: если `activeAttempt` есть — показывать его вопросы (снапшот), уже отвеченные — с `answers` (подсветка `correct`, `correctOptionId`, `explanation`); иначе кнопка «Начать тест» → `POST .../theory/attempts`; для нового прохождения после завершения — та же кнопка (POST создаст следующую попытку; количество не ограничено).
- Отправка ответа: `POST .../attempts/:attemptId/answers {questionId, optionId}`; блокировать кнопки на время запроса; при `replayed:true` считать ответ уже принятым; после ответа обновлять `score`/`answeredCount`; при `result !== null` показать итог (`passed`, `score/maxScore`, `scorePercent`, `reward`) и заново запросить `GET theory` (после завершения `activeAttempt` станет `null`, если нет другой активной попытки; при этом `content`/`questions` вернутся к текущему опубликованному материалу, а `test.passed=true`). Если `result.reward.granted=false && result.reward.alreadyGranted=true` — показать «награда уже начислена ранее», а не повторное начисление.
- После `reload` всё восстанавливается из `GET theory`: активная попытка, её вопросы, ответы и счёт; прогресс изучения — из `progress`.
- История ученика: `GET .../theory/attempts` (только свои попытки, с раскрытыми ответами). История преподавателя: `GET /api/v1/courses/:courseId/nodes/:nodeId/theory/attempts[?studentId=]`.
- В `studentCourseView` у узлов может быть поле `theory` — можно показывать бейдж «Тест пройден/не пройден» и блокировку; но окончательное решение о доступности — за сервером (`status`, `startNode`).

## 9. Ограничения и сознательные упрощения

- Явного версионирования и хранения старых редакций материала нет: PUT перезаписывает материал (инкремент `revision`), но все попытки (начатые и завершённые) сохраняют полный снапшот и работают на нём.
- При каждом PUT вопросы и варианты получают новые UUID; старые id продолжают работать только в уже созданных попытках.
- Нет отмены/сброса/удаления попытки и нет лимита попыток; незавершённая попытка всегда возвращается при `POST attempts` (`resumed: true`), новая не создаётся, пока не отвечены все вопросы текущей.
- Нет эндпоинтов удаления материала, снятия отметки прогресса, удаления истории; история и ответы append-only на уровне БД.
- Поддерживаются только перечисленные типы блоков; изображения, таблицы, видео, формы, вложения, формулы не поддерживаются.
- Объяснение к вопросу необязательно (может быть пустым); тексты вариантов не обязаны быть уникальными.
- Прогресс изучения привязан к `sectionId` внутри материала: при смене структуры разделов старые отметки не переносятся на новые разделы (остаются в БД).
- Гейтинг не откатывает уже начатые/завершённые узлы и не мешает преподавателю подтвердить урок; он блокирует только старт ещё не начатых узлов, у которых есть обязательный опубликованный тест у предшественника.
- Награда `rewardCoins=0`/`rewardXp=0` допустима валидацией, но нулевые награды отдельно E2E не проверялись (проверены 10/10 по умолчанию, 25/15 и 999/999, а также отсутствие начисления при провале и повторах).
- Списки истории не пагинированы.
- Существующий rate limit логина/принятия приглашений (in-memory, на процесс) не относится к теории; при частых повторных запусках E2E он может вернуть `429` — для чистого прогона backend перезапускается, БД пересоздаётся.
- `src/` не изменялся: отображение источника награды `theory_test` и кнопка копирования кода — задача frontend.

## 10. Файлы Stage 55

- `backend/src/db/migrations/023_learning_theory.sql` — схема, триггеры, индексы, расширение источника наград.
- `backend/src/theory/validation.ts` — zod-схемы, нормализация, лимиты, формулы баллов.
- `backend/src/theory/service.ts` — материал, попытки, ответы, награда, прогресс, истории, `loadTheoryGateInfo`.
- `backend/src/api/theory.ts` — HTTP-маршруты теории (teacher и student).
- `backend/src/server.ts` — подключение `handleTheoryRequest` (до `handleCoursesRequest`).
- `backend/src/courses/service.ts` — серверный гейтинг в `studentCourseView` и `startNode`, поле `theory` у узлов.
- `scripts/stage55-api-e2e.mjs` — E2E-сценарий (запускается на своей synthetic БД и своём backend).
- `docs/rewrite/STAGE55_THEORY_API.md` — этот контракт.
- `docs/rewrite/checks/stage55-api-e2e.txt` — полный лог проверки.

## Проверка

- `npx tsc -p backend/tsconfig.json --noEmit` — exit 0, ошибок нет.
- `npm run backend:build` — exit 0 (`tsc -p backend/tsconfig.json`).
- `scripts/stage55-api-e2e.mjs` на отдельной БД `tutor_flow_theory` (PostgreSQL `127.0.0.1:56032`, БД пересоздана с нуля) и отдельном backend на `127.0.0.1:3109`: миграции `001`–`023` применены с нуля (`schema_migrations`: 23 записи, от `001_initial.sql` до `023_learning_theory.sql`), два преподавателя созданы через `bootstrapTeacher`; итог — **785 проверок пройдено, 0 провалено, exit 0**. Полный вывод: [checks/stage55-api-e2e.txt](checks/stage55-api-e2e.txt).
- Что покрыто реальными HTTP/SQL-проверками: teacher create/update/validation (1–5 вопросов, 2–6 вариантов, ровно один правильный, пустые/длинные тексты, `language`, разделы, `expectedRevision`); значения по умолчанию 70%/10/10/обязателен/опубликован; отсутствие правильных ответов и объяснений в ответах ученика до проверки и в `activeAttempt.questions`; права (аноним 401, чужой преподаватель 404, несоответствие роли 403, чужой/неназначенный курс 404, чужая попытка 404 без изменений); прогресс изучения (разделы и блоки, идемпотентность, 404/400, сохранение старых отметок в БД); гейтинг (`studentCourseView`: `theory`, `locked`/`available`, `gatingActive` при `isPublished && requiredForProgression`; `startNode` → `409 THEORY_TEST_REQUIRED` только при завершённых предшественниках); тест не завершает урок, преподаватель подтверждает урок отдельно; неверный ответ → `failed`, повторные попытки без ограничений (включая успешные), история сохраняется; повторная отправка того же ответа (`replayed:true`, без дублей и повторной награды), другой вариант → `409 ANSWER_ALREADY_SUBMITTED`; после последнего вопроса — итог; `passScore=ceil(threshold*count/100)` (в т.ч. 60%/3 → 2, 100%/2 → 2); награда 25/15 и 999/999 ровно один раз (ledger: 2 строки на ученика, `source='theory_test'`, `source_id=materialId`), повторные успешные попытки и провалы не фармят; смена материала/порога/наград/снятие с публикации не ломают начатую попытку (исходные `questions`/`options`/порог/награда/контент, старые id работают), новая попытка получает новую редакцию; снятый материал без активной попытки — только чтение из последнего снапшота; старый курс без материалов — без поля `theory`, прежние статусы, `startNode`, идемпотентность и `completedCount`; ограничения БД (append-only ответов, неизменяемость снапшота/порога/статуса, запрет DELETE попытки и материала с попытками, уникальность материала на узел, частичный уникальный индекс «один правильный», отложенные триггеры, CHECK позиции вопроса).
- Временный backend на порту 3109 и synthetic-БД `tutor_flow_theory` после прогона остановлены/удалены; стенд `PG:56032` (рабочая БД `tutor_flow_stand_ui`), backend `3108` и preview `5183` не перезапускались и не изменялись.
