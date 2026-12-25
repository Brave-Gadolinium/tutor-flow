# Игровой профиль ученика и карта обучения - план реализации

> **Для агентных исполнителей:** перед реализацией обязательно использовать `superpowers:subagent-driven-development` или `superpowers:executing-plans`. Выполнять задачи последовательно, небольшими проверяемыми шагами.

**Цель:** превратить Tutor-Flow из кабинета расписания преподавателя в двухролевую систему обучения, где ученик проходит карту курса, развивает персонажа, получает монеты за уроки и домашние задания, а контрольные оформлены как боссы.

**Архитектура:** сохранить существующий контур преподавателя - расписание, карточки учеников, выплаты преподавателю, локальный backup - и добавить поверх него отдельный домен обучения. Учебные события, награды и прогресс ученика не должны смешиваться с `PaymentRecord`, который сейчас означает деньги преподавателя от ученика. На первом этапе приложение остается local-first на Dexie/IndexedDB, но новые сущности проектируются так, чтобы позднее вынести их в backend и синхронизировать по пользователю.

**Стек:** React 19, TypeScript, Vite, Zustand, Dexie/IndexedDB, React Router, React Hook Form, Zod, Vitest, Testing Library. Для карты курса использовать CSS/SVG и обычные React-компоненты; отдельный игровой движок не нужен.

**Основание:** текущая функциональность и существующие интерфейсы в репозитории `D:\Tutor` на ветке `main`.

## Границы и решения продукта

### Подтверждено в текущем коде

- Приложение - frontend-прототип без backend, аккаунтов и разграничения доступа.
- Основные записи - `Student`, `RecurringLesson`, `LessonOverride`, `ParticipantCharge`, `PaymentRecord`.
- Урок может быть запланирован, проведен или отменен.
- Преподаватель уже может отметить оплату урока учеником; это финансовый контур преподавателя и он не равен игровой валюте.
- Все данные хранятся локально в IndexedDB, backup экспортирует приложение целиком.
- Основные экраны - Сегодня, Календарь, Ученики, Карточка ученика, Аналитика, Настройки.

### Принятые продуктовые решения

- Роли: `teacher` и `student`. В локальном MVP переключение роли допустимо через демо-профиль; настоящая авторизация и приглашения входят в отдельный backend-этап.
- Игровая валюта называется `монеты` и является внутренней наградой, не рублями, не оплатой занятия и не налоговым платежом.
- Учитель вручную выбирает награду за присутствие на уроке и за домашнее задание из трех уровней: `меньше`, `достаточно`, `больше`. Точные числа задаются настройками курса, поэтому тексты уровней не зашиваются в бизнес-логику.
- Присутствие на уроке и домашнее задание - два независимых источника наград. За один и тот же урок можно выдать обе награды, но каждая операция должна быть идемпотентной.
- Контрольная - особый урок типа `boss`. Босс не выдает обычную награду до ручного завершения результата и отображается на карте как узел с повышенной ценностью и требованиями.
- Прогресс карты определяется не только количеством монет. Прохождение урока открывает следующий узел по правилам курса, а монеты и XP развивают персонажа.
- За пропуск и отмену монеты не выдаются. Учитель может вручную исправить ошибочную награду, но каждая корректировка сохраняется в журнале.
- Не вводить штрафы за пропуски в первой версии. Нужна поддерживающая механика: повторить узел, получить подсказку или выполнить дополнительное задание.

## Целевой пользовательский опыт

### Ученик

1. После входа видит свой профиль: персонажа, уровень, XP, баланс монет, серию занятий, ближайший урок и следующий доступный узел карты.
2. Открывает карту курса и двигается слева направо или сверху вниз по цепочке узлов. Узлы имеют состояния: `заблокирован`, `доступен`, `в процессе`, `пройден`, `босс побежден`.
3. После проведенного урока видит событие награды: например, `+25 монет за урок`, с указанием выбранного учителем уровня. Награда не появляется до фиксации присутствия учителем.
4. Видит домашние задания: что задано, срок, статус, отправленный ответ или ссылку, комментарий учителя и награду.
5. После проверки домашнего задания видит `+монеты`, XP и короткую обратную связь. При нулевой награде результат должен объясняться, а не выглядеть как ошибка.
6. Может открыть достижения и инвентарь персонажа. В первой версии монеты тратятся только на косметические предметы и не влияют на академические оценки или доступ к учителю.
7. Перед контрольной видит карточку босса: темы, минимальные требования, рекомендуемую подготовку, награду и историю попыток.

### Преподаватель

1. В календаре и карточке ученика видит блок `Обучение` рядом с существующим финансовым блоком.
2. В карточке проведенного урока отмечает присутствие каждого ученика. Для каждого присутствующего выбирает уровень награды за урок: `меньше`, `достаточно`, `больше`.
3. В той же карточке создает домашнее задание или открывает уже созданное. После получения работы выбирает награду за ДЗ по тем же трем уровням, добавляет комментарий и подтверждает выдачу.
4. Может отметить урок как контрольную и связать его с узлом карты. По итогам контрольной выбирает `не пройден`, `пройден`, `побежден с бонусом`; это влияет на разблокировку следующего узла и дополнительную награду.
5. В профиле ученика видит timeline событий, текущий узел, историю наград, активные задания, достижения и журнал корректировок.
6. В настройках курса задает значения трех уровней, правила XP, стоимость косметики и условия боссов. Значения сохраняются в снимке события, чтобы изменение настроек не переписывало прошлые награды.

## Игровая экономика

### Награды

Для каждого типа награды хранить не только сумму, но и выбранный уровень:

```ts
type RewardTier = "low" | "standard" | "high";
type RewardSource = "lesson_attendance" | "homework" | "boss" | "achievement" | "manual_adjustment";

interface RewardTierConfig {
  low: number;
  standard: number;
  high: number;
}
```

Дефолтные значения для демо-среды: за урок `10 / 25 / 40` монет, за ДЗ `10 / 25 / 40` монет, за босса `50 / 100 / 150` монет. Это стартовая конфигурация, а не неизменное правило продукта. В интерфейсе показывать понятные названия уровней и конкретное количество монет до подтверждения.

### XP и уровни

- За подтвержденный урок: `10 / 20 / 30 XP`.
- За проверенное ДЗ: `10 / 20 / 30 XP`.
- За побежденного босса: отдельная конфигурация XP.
- Формула MVP: уровень `n` требует `100 * n` суммарного XP для перехода на следующий уровень. Формулу вынести в `progressionService.ts`, не вычислять в компонентах.
- Смена уровня должна быть отдельным событием, чтобы показывать поздравление и выдавать achievement при необходимости.

### Правила целостности

- Начисление монет - ledger-first: сначала записывается неизменяемое событие в `rewardTransactions`, затем баланс пересчитывается или обновляется транзакционно.
- Повторное нажатие `Выдать награду` не создает вторую запись: уникальный ключ идемпотентности - `source + sourceId + studentId + rewardKind`.
- Отмена/изменение проведенного урока не удаляет историю. Для исправления создается обратная транзакция с причиной.
- Баланс не может стать отрицательным. Трата монет проверяет доступный баланс внутри Dexie transaction.
- Награда за ДЗ выдается только после статуса `reviewed` и один раз на ревизию работы.
- Награда за присутствие выдается только если `lesson.status === "completed"` и `attendance.status === "present"`.

## Доменная модель и миграция данных

Не расширять `Student` десятком игровых полей. Добавить отдельные модели в `src/entities/learning/model.ts` и таблицы Dexie в новой версии схемы.

```ts
type CourseNodeKind = "lesson" | "practice" | "checkpoint" | "boss";
type CourseNodeStatus = "locked" | "available" | "in_progress" | "completed";
type AttendanceStatus = "present" | "absent" | "late" | "excused";
type HomeworkStatus = "assigned" | "submitted" | "reviewed" | "returned";

interface StudentProfile {
  id: string;
  studentId: string;
  displayName: string;
  avatarId: string;
  characterClass: string;
  level: number;
  xp: number;
  coinsBalance: number;
  currentCourseId: string | null;
  currentNodeId: string | null;
  createdAt: string;
  updatedAt: string;
}

interface Course {
  id: string;
  title: string;
  description: string;
  isActive: boolean;
  rewardConfig: { lesson: RewardTierConfig; homework: RewardTierConfig; boss: RewardTierConfig };
  createdAt: string;
  updatedAt: string;
}

interface CourseNode {
  id: string;
  courseId: string;
  title: string;
  description: string;
  kind: CourseNodeKind;
  position: number;
  prerequisiteNodeIds: string[];
  requiredLevel: number;
  bossConfig?: { attemptsAllowed: number | null; reward: RewardTierConfig; xp: RewardTierConfig };
}

interface StudentNodeProgress {
  id: string;
  studentId: string;
  nodeId: string;
  status: CourseNodeStatus;
  startedAt?: string | null;
  completedAt?: string | null;
  attempts: number;
  updatedAt: string;
}

interface LessonAttendance {
  id: string;
  lessonOverrideId: string;
  studentId: string;
  status: AttendanceStatus;
  note: string;
  updatedAt: string;
}

interface HomeworkAssignment {
  id: string;
  studentId: string;
  lessonOverrideId: string | null;
  courseNodeId: string | null;
  title: string;
  description: string;
  dueAt: string | null;
  status: HomeworkStatus;
  submissionText: string;
  submissionUrl: string;
  teacherComment: string;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface RewardTransaction {
  id: string;
  studentId: string;
  source: RewardSource;
  sourceId: string;
  rewardKind: "coins" | "xp";
  amount: number;
  tier: RewardTier | null;
  reason: string;
  reversalOfId: string | null;
  createdBy: string;
  createdAt: string;
}

interface Achievement {
  id: string;
  code: string;
  title: string;
  description: string;
  iconId: string;
  criteriaVersion: number;
}

interface StudentAchievement {
  id: string;
  studentId: string;
  achievementId: string;
  unlockedAt: string;
  rewardTransactionId: string | null;
}

interface CharacterItem {
  id: string;
  code: string;
  title: string;
  slot: "avatar" | "background" | "badge" | "frame";
  priceCoins: number;
  isActive: boolean;
}

interface StudentInventoryItem {
  id: string;
  studentId: string;
  itemId: string;
  purchasedAt: string;
  equipped: boolean;
}
```

Добавить таблицы: `studentProfiles`, `courses`, `courseNodes`, `studentNodeProgress`, `lessonAttendances`, `homeworkAssignments`, `rewardTransactions`, `achievements`, `studentAchievements`, `characterItems`, `studentInventoryItems`. Индексы минимум: по `studentId`, `courseId`, `lessonOverrideId`, `source + sourceId`, `status`, `dueAt` и составной уникальный ключ для идемпотентности reward event.

Миграция v3 должна:

1. Создать `StudentProfile` для каждого существующего активного `Student` с уровнем 1, XP 0, балансом 0 и дефолтным avatar.
2. Не менять существующие `payments`, `participantCharges`, суммы и статусы уроков.
3. Создать необязательный demo-course только при явном включении demo seed, а не при каждом запуске приложения.
4. Быть повторно безопасной: повторный запуск не дублирует профили и награды.
5. Обновить backup schema version и валидировать импорт старого backup с отсутствующими новыми таблицами.

## Карта приложения и UI

### Новые маршруты

- `/student` - личный режим ученика: обзор, ближайший урок, баланс, серия и следующий шаг.
- `/student/course/:courseId` - карта курса.
- `/student/homework` - задания и отправка ответа.
- `/student/achievements` - достижения, уровень и персонаж.
- `/teacher/students/:studentId/learning` - учебный профиль ученика для учителя.
- `/teacher/courses` и `/teacher/courses/:courseId` - управление курсами, узлами и reward config.

Существующие маршруты сохранить. Для локального MVP роль должна быть видна в шапке; переключатель роли размещать только в demo/settings и явно пометить как демо.

### Компоненты

Создать:

- `src/features/learning/CourseMap.tsx` - визуализация узлов, связей, состояний и фокуса на следующем узле.
- `src/features/learning/StudentHeroCard.tsx` - персонаж, уровень, XP, монеты и серия.
- `src/features/learning/RewardTierPicker.tsx` - три варианта награды с конкретными значениями и radio semantics.
- `src/features/learning/LessonRewardPanel.tsx` - посещаемость, награда за урок, ДЗ и состояние выдачи.
- `src/features/learning/HomeworkCard.tsx` и `HomeworkReviewModal.tsx`.
- `src/features/learning/BossCard.tsx` и `BossResultModal.tsx`.
- `src/features/learning/AchievementGrid.tsx`, `CharacterInventory.tsx`, `RewardToast.tsx`.
- `src/pages/student/StudentHomePage.tsx`, `CourseMapPage.tsx`, `HomeworkPage.tsx`, `AchievementsPage.tsx`.
- `src/pages/teacher-learning/TeacherStudentLearningPage.tsx`, `CourseEditorPage.tsx`.

Сервисы:

- `src/shared/services/learningService.ts` - создание профиля, получение summary, progress queries.
- `src/shared/services/rewardService.ts` - начисление, reversal, баланс, idempotency.
- `src/shared/services/progressionService.ts` - XP, level, prerequisites, unlock logic.
- `src/shared/services/homeworkService.ts` - assignment lifecycle and review.
- `src/shared/services/achievementService.ts` - criteria evaluation and unlock.
- `src/shared/services/courseService.ts` - CRUD course/node and validation of graph.

## План реализации по этапам

### Этап 0. Продуктовый контракт и UX-прототип

**Файлы:** `docs/product/student-learning-game.md`, `src/entities/learning/model.ts`.

- Зафиксировать словарь: монеты, XP, уровень, узел, босс, присутствие, ДЗ, достижение.
- Утвердить дефолтные значения reward tiers и возможность редактирования.
- Сделать низкодетальный прототип трех ключевых экранов: профиль ученика, карта курса, карточка урока учителя.
- Согласовать, что монеты не являются рублями и не влияют на финансовую оплату урока.

**Приемка:** учитель может по одному макету понять, где подтвердить присутствие и где выдать ДЗ-награду, ученик - где следующий шаг и баланс.

### Этап 1. Домен, Dexie v3 и безопасный backup

**Файлы:** `src/entities/learning/model.ts`, `src/shared/db/appDb.ts`, `src/shared/db/bootstrap.ts`, `src/shared/services/backupService.ts`, `src/test/learningMigration.test.ts`.

- Добавить типы, таблицы и индексы из раздела модели.
- Ввести Zod-схемы для импортируемых learning records.
- Написать миграцию профилей из `Student`.
- Расширить backup экспорт/импорт с `schemaVersion: 3`; старые backup импортируются с пустыми learning tables.
- Не включать demo-course в автоматический bootstrap.

**Тесты:** миграция создает ровно один профиль на ученика; повторная миграция идемпотентна; старый backup не ломает импорт; платежи и уроки byte-for-byte не меняются.

### Этап 2. Сервисы прогресса и ledger наград

**Файлы:** `src/shared/services/rewardService.ts`, `progressionService.ts`, `learningService.ts`, соответствующие unit tests.

Обязательные интерфейсы:

```ts
awardReward(input: {
  studentId: string;
  source: RewardSource;
  sourceId: string;
  tier: RewardTier;
  coins: number;
  xp: number;
  reason: string;
  createdBy: string;
}): Promise<{ coinTransactionId: string; xpTransactionId: string; balance: number; level: number }>;

reverseReward(input: {
  transactionId: string;
  reason: string;
  createdBy: string;
}): Promise<void>;

getStudentLearningSummary(studentId: string): Promise<{
  profile: StudentProfile;
  currentNode: CourseNode | null;
  nextNode: CourseNode | null;
  activeHomework: HomeworkAssignment[];
  recentRewards: RewardTransaction[];
}>;
```

- Сделать начисление и изменение профиля одной Dexie transaction.
- Запретить повторную выдачу по тому же source key.
- Сохранять снимок `amount` и `tier` в transaction.
- Реализовать reversal вместо физического удаления.
- Проверить отрицательные и дробные суммы, неизвестный tier, отсутствующего ученика и повторный запрос.

**Тесты:** idempotency; rollback при ошибке; баланс и XP после серии событий; reversal; повышение уровня ровно один раз; баланс не уходит ниже нуля.

### Этап 3. Курсы, узлы и карта

**Файлы:** `courseService.ts`, `CourseMap.tsx`, `CourseMapPage.tsx`, `StudentHeroCard.tsx`, `progressionService.ts`.

- Реализовать CRUD курса и узлов только для teacher mode.
- Проверять отсутствие циклов, существование prerequisites, уникальность position и наличие ровно одного стартового узла.
- Вычислять доступность узла из prerequisites и `requiredLevel`.
- Строить карту с визуальными состояниями и доступным действием `Открыть урок`/`Начать подготовку`.
- Для маленького экрана карта должна иметь вертикальный режим; не полагаться только на hover.
- После завершения учебного события пересчитывать progress и разблокировать следующие узлы.

**Тесты:** линейный граф, ветвление, заблокированный prerequisite, цикл, boss node, повторное открытие уже пройденного узла.

### Этап 4. Присутствие и награда за урок

**Файлы:** `lessonService.ts` или расширение `scheduleService.ts`, `LessonRewardPanel.tsx`, `RewardTierPicker.tsx`, `LessonOccurrenceModal.tsx`, `teacher-learning` tests.

- Добавить независимую `LessonAttendance` на каждого участника урока.
- В карточке урока показывать для каждого ученика статус `не отмечен / был / не был / опоздал / уважительная причина`.
- Кнопка выдачи за урок активна только для `completed + present`.
- После выбора tier показать сумму монет и XP, причину и финальное подтверждение.
- Для существующих уроков без attendance показывать `не отмечен`, не выдавать автоматически награды.
- При попытке изменить выданную награду показывать reversal flow с обязательной причиной.

**Приемка:** учитель может провести урок, отметить одного из двух учеников присутствующим, выдать ему одну награду и не начислить второму; повторный клик не удваивает баланс.

### Этап 5. Домашние задания

**Файлы:** `homeworkService.ts`, `HomeworkCard.tsx`, `HomeworkReviewModal.tsx`, `HomeworkPage.tsx`, модификации lesson modal и student detail.

- Учитель создает ДЗ из урока или узла курса: название, описание, срок, формат ответа.
- Ученик видит активные и просроченные ДЗ, может отправить текст или URL.
- Статусы: `assigned -> submitted -> reviewed`; `returned` означает возврат на доработку.
- При `reviewed` учитель выбирает reward tier, пишет комментарий и одним действием фиксирует review и награду.
- Повторная отправка создает новую ревизию или новую submission record; не перезаписывать историю проверки.
- Просрочка влияет на видимость и reminder, но не должна автоматически обнулять возможную награду.

**Тесты:** жизненный цикл, пустая отправка, повторная ревизия, просроченное ДЗ, выдача ровно одной награды на review revision, изменение комментария без повторного начисления.

### Этап 6. Боссы-контрольные и достижения

**Файлы:** `BossCard.tsx`, `BossResultModal.tsx`, `achievementService.ts`, `AchievementGrid.tsx`, `AchievementsPage.tsx`.

- Связать `boss` node с уроком типа `boss` и обязательными prerequisite nodes.
- До контрольной показывать checklist тем, попытки и потенциальную награду.
- Учитель фиксирует результат: `failed`, `passed`, `passed_with_bonus`.
- `passed` завершает node и разблокирует следующий; `failed` увеличивает attempts, но не завершает node.
- `passed_with_bonus` выдает bonus reward отдельным source event, не меняя базовую награду.
- Реализовать первые достижения: `first_lesson`, `five_lessons`, `first_homework`, `homework_streak_3`, `first_boss`, `boss_without_hints`, `level_5`.
- Проверка достижений должна быть идемпотентной и не выдавать повторный achievement reward.

**Тесты:** победа/поражение босса, лимит попыток, бонусная победа, разблокировка следующего узла, повторная проверка criteria.

### Этап 7. Персонаж, магазин и мотивационный слой

**Файлы:** `CharacterInventory.tsx`, `characterService.ts`, `ShopPage.tsx` или секция в `AchievementsPage.tsx`, `src/shared/ui/styles.css`.

- В первой версии сделать косметику: аватар, фон, рамка, badge. Никаких усилений, которые изменяют учебный результат.
- Покупка - атомарная транзакция: проверить баланс, создать inventory item, записать debit transaction.
- Повторная покупка одного уникального item запрещена, если это не задуманный расходуемый предмет.
- Экипировка одного item на slot снимает `equipped` у прежнего предмета.
- Нулевой баланс и гонка двух покупок должны завершаться понятным отказом.

**Тесты:** покупка, недостаточный баланс, повторная покупка, экипировка, rollback при ошибке.

### Этап 8. Ролевая оболочка, уведомления и polish

**Файлы:** `src/app/router.tsx`, `AppShell.tsx`, `uiStore.ts`, страницы профиля, `ReminderProvider.tsx`, стили.

- Добавить demo role switch и разделить навигацию teacher/student без копирования доменной логики.
- Добавить напоминания о ближайшем уроке, непроверенном ДЗ, открытом boss и доступном следующем узле.
- Реализовать reward toast и экран итогов урока с reduced-motion режимом.
- У каждого состояния предусмотреть loading, empty, error и offline copy.
- Проверить keyboard navigation, focus trap модалок, labels для выбора награды, контраст и мобильную ширину.

### Этап 9. Подготовка к backend

Это не блокирует local-first MVP, но должно быть описано до production.

- Добавить `userId`, `tenantId`, `createdBy`, `updatedBy`, `version` ко всем изменяемым учебным сущностям.
- Не доверять клиентскому балансу: backend должен принимать команду `award/reverse/purchase`, проверять права и проводить ledger transaction на сервере.
- Ввести optimistic concurrency для lesson review и homework review.
- Добавить server-side auth, invite flow, row-level authorization и audit log.
- Синхронизацию проектировать как event-based pull/push с idempotency keys, а не как blind table overwrite.

## Изменения существующего кода

- `src/entities/student/model.ts`: оставить базовые контактные и финансовые поля; не хранить там coins/xp.
- `src/entities/lesson/model.ts`: добавить только учебные ссылки при необходимости (`learningNodeId`, `lessonKind`), не менять смысл `ParticipantCharge`.
- `src/entities/payment/model.ts`: не переиспользовать для игровых денег.
- `src/shared/db/appDb.ts`: новая schema version и таблицы learning domain.
- `src/shared/db/bootstrap.ts`: только безопасная миграция; demo seed отдельной явной командой.
- `src/shared/services/backupService.ts`: versioned export/import и валидация.
- `LessonOccurrenceModal.tsx`: встроить `LessonRewardPanel`, сохранив текущую оплату урока и самозанятость.
- `StudentDetailPage.tsx`: добавить вкладки или блоки `Профиль`, `Обучение`, `ДЗ`, `Награды`, не удаляя историю оплаты.
- `AppShell.tsx` и `router.tsx`: добавить режимы и маршруты, не ломая teacher URLs.

## Сквозные критерии приемки

1. Для существующего backup после миграции все уроки, оплаты, долги и аналитика совпадают с исходными.
2. Учитель не может выдать награду за отмененный, незавершенный или неприсутствованный урок.
3. Один source event дает максимум одну активную coin-транзакцию и одну XP-транзакцию.
4. Ученик видит баланс, XP, уровень, карту, следующий узел, ДЗ и достижения без доступа к финансовой оплате уроков других учеников.
5. Награда за lesson attendance и награда за homework review отображаются раздельно в ledger и timeline.
6. Контрольная-босс не считается пройденной при простом создании урока; нужен результат учителя.
7. Изменение reward config не меняет уже выданные суммы.
8. Reversal сохраняет исходную запись, добавляет корректирующую запись и пересчитывает баланс.
9. Purchase не может привести баланс к отрицательному значению даже при двойном действии.
10. Карта курса корректно показывает ветвления, блокировки, текущий узел, пройденные узлы и босса.
11. Все новые сервисы покрыты unit-тестами; ключевые сценарии teacher/student пройдены browser E2E.
12. `npm test`, `npm run build`, `git diff --check` проходят; нет секретов и production writes.

## Стратегия тестирования

- Unit: сервисы наград, миграция, XP/level, graph validation, homework state machine, achievement criteria.
- Integration: Dexie transactions, backup import/export, обновление урока с reward panel, rollback.
- Component: CourseMap states, RewardTierPicker keyboard/labels, HomeworkReviewModal, BossResultModal, empty/error states.
- E2E: teacher creates student and course -> schedules lesson -> marks present -> awards low/standard/high; student sees coins and next node; teacher creates/reviews homework; student submits; teacher defeats boss; backup restore preserves ledger.
- Regression: текущие 24 теста расписания, billing, reminders, analytics и self-employment должны остаться зелеными.

## Приоритеты поставки

### P0 - обязательный MVP

Миграция, профили, курс/карта, посещаемость, три reward tiers за урок, ДЗ с review, ledger/idempotency, student/teacher screens, backup compatibility.

### P1 - сильный игровой контур

XP/уровни, боссы, achievements, reward toast, reminders, branch map, character cosmetics and shop.

### P2 - production readiness

Backend, auth, invites, sync, audit, push notifications, analytics по обучению, real-time collaboration.

## Риски и ограничения

- Local-first не защищает игровые деньги от изменения IndexedDB пользователем. Это приемлемо только для MVP/демо; для реальных учеников нужен backend ledger.
- Двухролевой режим без auth не является разграничением доступа.
- Числа наград и формула XP требуют проверки на реальных учениках через короткий пилот; в коде они должны быть конфигурацией.
- Нельзя использовать финансовую оплату ученика как доказательство присутствия или источник монет.
- Нужна политика приватности для контактов, домашних работ и аватаров до публикации.
- Не добавлять азартные случайные награды, таймеры, публичные рейтинги и штрафы без отдельного согласования с педагогической целью.

## Результат после выполнения плана

Пользователь получает два связанных, но независимых контура: преподаватель управляет уроком, присутствием, ДЗ и наградой; ученик видит персональный путь обучения, получает монеты/XP за подтвержденные действия, проходит карту и побеждает боссов-контрольные. Финансовая оплата занятия, самозанятость и игровая валюта остаются разными доменами и не ломают существующую аналитику.
