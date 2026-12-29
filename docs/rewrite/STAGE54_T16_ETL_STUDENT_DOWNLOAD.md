# T16 (T15.3): скачивание импортированных вложений ДЗ учеником и преподавателем — HTTP E2E

Дата: 2026-12-29. Только синтетический снимок `test-data/synthetic-backup-v4-files.json`; реальные данные и внешняя почта не использовались, секреты не логировались, commit/push не выполнялись.

## Команда

```bash
cd /d/Tutor-rewrite-pilot && node scripts/stage54-etl-student-download-e2e.mjs
```

Скрипт самодостаточен: поднимает локальный PostgreSQL (loopback `56032`, если он ещё не запущен), создаёт свежую БД `tutor_flow_t16_student_download`, применяет миграции, бутстрапит двух синтетических преподавателей (владелец и чужой), прогоняет ETL (`legacy-etl-stage.mjs --apply`, `legacy-etl-normalize.mjs --apply`, сборку backend, `legacy-etl-homework-files.mjs --apply`) и запускает собственный backend на `127.0.0.1:3107` с `HOMEWORK_STORAGE_DIR` и `MAIL_OUTBOX_DIR` в `.tmp/stage54`. Пароли генерируются случайно и живут только в памяти процесса. В `finally` останавливается только свой backend (по PID), удаляется только своя БД, PostgreSQL останавливается только если его запустил скрипт, `.tmp/stage54` удаляется.

Временные файлы, которые скрипт трогает вне `.tmp/stage54`: `docs/rewrite/checks/stage54/`, `docs/rewrite/checks/stage54-etl-student-download-e2e.txt`.

## Что проверено

1. **Свежая БД и ETL.** staging 104 строки/19 таблиц, normalize APPLIED (`studentsInserted=4`, `homeworkSubmissionsInserted=6`), файлы APPLIED (`submissions=6 filesInserted=6 filesReplayed=0 filesOnDiskCreated=6`).
2. **Аккаунты импортированных учеников.** После ETL у всех 4 импортированных учеников `user_id IS NULL` (вход невозможен). Владелец-преподаватель выпускает приглашения Артёму и Еве (`POST /api/v1/students/:id/invitations` → 201, одноразовый `path=/join?token=…`, тот же токен приходит в outbox-письмо); ученики активируют аккаунты через `POST /api/v1/auth/accept-invite` с паролями ≥12 символов; повторное использование токена → 400 `INVALID_INVITE` без cookie; `POST /api/v1/auth/register` → 403 `REGISTRATION_DISABLED`. Оба ученика входят, `/auth/me` возвращает роль `student`.
3. **Просмотр ДЗ учеником.** `GET /api/v1/me/homework` → 5 импортированных заданий только у Артёма; `GET /api/v1/me/homework/:id` → ревизии 3, 2, 1 и 6 вложений (3+2+1) с ожидаемыми `id`, именами (включая кириллицу), MIME, размерами, SHA-256 и `downloadUrl` вида `/api/v1/me/homework/attachments/<id>/download`.
4. **Скачивание учеником.** Все 6 вложений через `GET /api/v1/me/homework/attachments/:id/download` с cookie ученика: 200, байты совпадают с независимо декодированным `data:`-оригиналом из снимка, `content-length`, `x-file-sha256`, `content-type`, `content-disposition` (`attachment` + RFC 5987 `filename*` с корректным `encodeURIComponent`), `x-content-type-options: nosniff`, `cache-control: private, no-store`. Проверены TXT, CSV, PNG, PDF.
5. **Скачивание преподавателем.** Все 6 вложений через `GET /api/v1/homework/attachments/:id/download` с cookie преподавателя-владельца — те же байты и заголовки (teacher download не сломан).
6. **Ownership/role-матрица (80+ отказов).** Аноним → 401 на обоих download-маршрутах (16 проверок). Чужой ученик (Ева) → 404 на student-download и 403 на teacher-namespace (по 6+6). Чужой преподаватель → 404 на teacher-download (6) и 404 на student-download (6, см. наблюдение ниже). Владелец-ученик на teacher-namespace → 403 (6). Преподаватель на `/api/v1/me/homework` (список и деталь) → 403 (2). Чужое приглашение → 404. Финансы (`/api/v1/finance/students/:id` и др.) для ученика → 403. Неизвестный/невалидный UUID вложения → 404. POST на download → 405. Тела всех отказов не содержат SHA-256/имени файла и короче 4096 байт, содержат `error.code`/`error.message`. После отказов владелец-ученик снова успешно скачивает файл.
7. **Инварианты БД.** `users=4` (2 teacher + 2 student, `email_confirmed=true`), `student_profiles=4`, `user_id` заполнен ровно у Артёма и Евы и совпадает с `id` из `accept-invite`; приглашений 2, оба `accepted_at IS NOT NULL`, в БД только `sha256(token)` (64 hex); `learning_homework_attachments=6` с корректными `teacher_id`, `student_id`, `assignment_id`, `submission_id`, `position`, MIME, размером, SHA-256; `learning_homework_submissions=6`, `learning_homework_assignments=5`; 6 файлов на диске побайтово равны снимку.
8. **Рестарт backend.** Старые cookie сессий продолжают работать, свежие логины ученика и преподавателя заново скачивают все 6 файлов.
9. **Идемпотентность ETL.** Повторный прогон `stage`, `normalize`, `files` → `REPLAY` с нулём вставок; строки БД и файлы на диске (размер, mtime, SHA-256) не изменились; скачивание после replay снова проходит для всех 6 файлов учеником и преподавателем.
10. **Секреты.** 22 значения (пароли, токены приглашений, значения cookie) отсутствуют в логе и в итоговом `download-report.json`.

## Результат

- exit code **0**, `passes=11 checks=915`, длительность ~189 с.
- Итоговая строка лога: `STAGE54 ETL STUDENT DOWNLOAD PASSED passes=11 checks=915 ownerFiles=6 foreignDenied=true anonDenied=true restartPersisted=true replayIdempotent=true secretsLogged=false`.
- Лог: [checks/stage54-etl-student-download-e2e.txt](checks/stage54-etl-student-download-e2e.txt).
- Машиночитаемый отчёт: [checks/stage54/download-report.json](checks/stage54/download-report.json).
- После прогона: backend на `127.0.0.1:3107` не слушается, PostgreSQL остановлен (`pg_ctl status` exit 3), `.tmp` отсутствует, база `tutor_flow_t16_student_download` удалена.

## Найденный дефект и минимальное исправление (тестовый ETL-инструмент, не продуктовый код)

**Дефект.** `scripts/legacy-etl-normalize.mjs` перед вставкой ДЗ безусловно требовал пустую таблицу `learning_homework_attachments`: `if(count(*)>0 && submissionRows.length>0) throw`. Штатный порядок — `normalize` → `files` (файлы появляются уже после normalize). Поэтому любой повторный `node scripts/legacy-etl-normalize.mjs --teacher <uuid> --apply` на уже импортированной БД падал с «перед импортом ДЗ целевое хранилище вложений должно быть пустым: legacy не содержит файлов вложений», хотя все сдачи к этому моменту уже replayed и повторных вставок нет. До импорта файлов второй normalize работал (таблица была пуста), т.е. дефект проявлялся именно на целевом состоянии после фазы файлов.

**Исправление.** Условие-предохранитель теперь срабатывает только когда текущий прогон реально вставляет сдачи: `if(insertedSubmissions>0 && (SELECT count(*) FROM learning_homework_attachments)>0) throw …`. При первом импорте (`insertedSubmissions=6`, таблица пуста) поведение прежнее; при replay (`insertedSubmissions=0`) существующие вложения больше не блокируют идемпотентный повтор; смешанный случай (есть новые сдачи для вставки и уже есть файлы) по-прежнему останавливается. Файлы и строки не меняются, это подтверждено проверками replay в stage54 и прежним `stage46-files2-replay.txt`.

## Наблюдение (не менялось)

У download-маршрута `/api/v1/me/homework/attachments/:id/download` проверка роли пропускает `teacher` в обработчик, а `getAttachment` выбирает ветку по роли актора: для преподавателя это `teacher_id = actor.id`. Поэтому чужой преподаватель получает на этот URL 404 `NOT_FOUND` (как для неизвестного вложения), а не 403; преподаватель-владелец получил бы 200 на собственное вложение. Утечки чужих данных нет: чужой преподаватель не получает ни байт, ни метаданных; список и деталь `/api/v1/me/homework` для преподавателей по-прежнему 403. Продуктовый код не изменялся; в скрипте для foreign teacher на student-download зафиксировано ожидание 404. Если потребуется строгий 403 для teacher на `/me/...download`, это отдельное решение по продукту.

## Изменённые/созданные файлы (без commit)

- новый `scripts/stage54-etl-student-download-e2e.mjs`;
- изменён `scripts/legacy-etl-normalize.mjs` (одно условие + комментарий, см. выше);
- новый `docs/rewrite/STAGE54_T16_ETL_STUDENT_DOWNLOAD.md`;
- новые `docs/rewrite/checks/stage54-etl-student-download-e2e.txt`, `docs/rewrite/checks/stage54/download-report.json`;
- дополнения в `docs/rewrite/STATE.md` и `docs/rewrite/STAGE46_T16_ETL_ATTACHMENTS.md`.
