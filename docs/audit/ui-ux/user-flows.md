# Карта пользовательских сценариев

## Преподаватель

### Ежедневное управление уроком

`/` -> открыть карточку/статус -> `/lessons` -> завершить урок -> выбрать reward tier -> начислить награды -> toast/ledger.

Статус: **Passed** для showcase-сценария. E2E проверяет повторную выдачу и блокировку duplicate reward.

### Планирование расписания

`/calendar` -> фильтр -> drag/resize или создание урока -> occurrence modal -> сохранение.

Статус: **Partially checked**. Ошибка сохранения вызывает `info.revert()`, но не показывает пользователю причину (`CalendarPage.tsx:90-111`). На мобильном экране календарь выходит за viewport.

### Ведение учеников

`/students` -> поиск -> карточка ученика -> история уроков/оплат -> учебный профиль.

Статус: **Passed** на demo data. Search control требует accessible name.

### Создание сущностей

Dashboard -> `Новый ученик`/`Новый урок` -> заполнение -> validation -> save.

Статус: **Partially checked**. Open/close/focus/required validation подтверждены; persistence после успешной отправки не проверялась отдельным live сценариям, но сервисы покрыты unit-тестами.

## Ученик

### Первый вход в demo profile

`/student` -> обзор XP/монет/серии -> CTA `Продолжить обучение`.

Статус: **Failed**. CTA открывает отсутствующий `/student/course/:courseId/lesson`.

### Карта курса и босс

`/student/course/:courseId` -> выбор узла -> `/student/course/:courseId/boss` -> quiz -> success/failure -> attempt/result.

Статус: **Passed** для boss E2E, включая locked boss, попытку, Escape и reward-once. Обычный lesson branch не работает.

### Домашняя работа

`/student/homework` -> выбрать assignment -> ввести текст/URL -> отправить -> `Проверяется`.

Статус: **Passed** для текста и URL. **Failed/blocked** для файла как фактического attachment: UI принимает имя, но submission не содержит file payload.

### Персонаж и магазин

`/student/achievements` -> tab -> select item -> buy/equip -> balance/toast.

Статус: **Passed** в E2E, включая недостаток монет и price-based balance.

## Ошибочные и прерванные пути

| Путь | Результат | Статус |
|---|---|---|
| неизвестный URL | дефолтный React Router error screen | Failed UX |
| закрытие модалки Escape | закрытие и возврат фокуса | Passed |
| пустое имя ученика | inline validation, фокус на поле | Passed |
| ошибка сохранения calendar drag | revert без feedback | Major gap |
| нехватка монет | toast, баланс не меняется | Passed |
| student открывает teacher route | redirect на `/student` | Passed для demo, не authorization |
| offline/server failure | backend отсутствует | Not applicable locally / production gap |
