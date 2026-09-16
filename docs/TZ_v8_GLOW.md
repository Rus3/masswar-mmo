# TZ v8 — «GLOW» (причёска результата)

> **Source of truth**: `bible.md` / `TZ.md` / `TZ_v7_HYPOTHESIS.md` остаются актуальными для design-целей.
> Этот документ — **ТЗ с причёской**: визия → анти-глюк чек-лист → scope спринта → acceptance.
>
> **Дата**: 2026-09-17 (снепшот после v0.3.0 + v0.3.1-pre2).
> **Owner**: Мавис (по карт-бланшу Руслана).
> **Формат**: «как должно ощущаться → что технически для этого → как проверим».

---

## 🌅 Визия

**«Dune-пустыня с живыми кристаллами и патронами, где игрок хочет остаться ещё на пять минут — а потом ещё на полчаса»**.

MassWar уже работает. v0.3.0 выпущен, 28+ тестов зелёных, хромодинамика живёт. Но сейчас игра **технически играбельна, а эмоционально — скучновата**: red ammo кончается за один выстрел, боты стреляют только зелёным, heavy пули умирают в воздухе раньше времени. Игрок заходит → фармит U-коины → упирается в стену «красные патроны кончились, а новых взять негде» → уходит.

**GLOW** спринт чинит это:

1. **Патроны в мире** — red ammo перестаёт быть dead feature; игрок охотится за цветными коробками.
2. **Дальний выстрел работает** — heavy танк стреляет на свои 1536 px, а не на 728.
3. **Боты разнообразнее** — тир-микс аммо, не моно-зелёная стенка.
4. **Меньше мелких дёрганий** — XSS в leaderboard, stale `/api/info`, setTimeout без cleanup — закрыты.

После спринта игрок **заходит и не уходит**: есть чем заняться (искать ammo), есть чем рисковать (потерять цвет при неправильном кристалле), и боты не дают скучать.

---

## 🎯 Sprint 1 Scope (что делаю в этой сессии)

| # | ID | Что | Тип | Effort |
|---|---|---|---|---|
| 1 | REQ-2026-09-06-01 | **Ammo pickup** в мире | wow-фича | M |
| 2 | BUG-2026-09-06-05 | **BULLET_LIFE_MS** 1400 → 3000 (heavy dies at 728px) | bugfix P1 | S |
| 3 | REQ-2026-09-06-02 | **Боты тир-микс** ammo (uranium/plutonium/thorium) | wow-фича | S |
| 4 | BUG-2026-09-06-02 | **XSS** в `public/js/hud.js` (audit + textContent) | bugfix P2 | S |

**Не в scope** (явно):
- Worms / chromodynamics редизайн (отдельные спринты).
- God-module refactor `src/game.js` (31K bytes — L effort, не блокер).
- W+Mo mobile controls (DEFERRED, не для GLOW).
- TZ.md reconcile (128×128 vs 4000×3000) — сделаю одной строкой, если будет время.

---

## ✨ Детальный план

### 1. Ammo pickup (REQ-2026-09-06-01)

**Что видит игрок**: на карте иногда появляются светящиеся коробки трёх цветов (зелёная = U, синяя = P, красная = T). Наезжаешь → в `p.inventory[ammoType]` капает +5 (U/P) или +1 (T — потому что thorium редкий). Звук подбора (позже), визуальный pickupBurst (уже есть для coin — переиспользую).

**Технически**:
- `src/coins.js` — добавить `makeAmmoPickup(ammoType, amount, x, y)`. Возвращает `{id, type:'ammo', ammoType, amount, x, y, pickedUpAt:0}`.
- `src/systems/items.js` — расширить `tickPickups` веткой `coin.type === 'ammo'`: distance check → `player.inventory[coin.ammoType] = (player.inventory[coin.ammoType]||0) + coin.amount` → emit `EV.PICKUP` с `type:'ammo'` → `coin.pickedUpAt = now`.
- `src/constants.js` — добавить:
  - `AMMO_PICKUP_AMOUNT = {uranium:5, plutonium:5, thorium:1}` — thorium остаётся редким.
  - `AMMO_POOL_TARGET = 30` (не 200 как у кристаллов — патроны должны быть заметны, не фоновые).
  - `AMMO_POOL_WEIGHT_URANIUM = 5`, `AMMO_POOL_WEIGHT_PLUTONIUM = 3`, `AMMO_POOL_WEIGHT_THORIUM = 1` (weighted random при spawn).
  - `AMMO_RESPAWN_DELAY_MS = 8000` (чуть дольше, чем coin 5s — патроны = находка).
  - `AMMO_SPAWN_INTERVAL_MS = 2000` (медленнее, чем coin 1s).
- `src/systems/items.js` — `seedAmmoPool(game, target)` + `maybeTopUpAmmoPool(game, now)`. Зеркало `seedCoinPool` / `maybeTopUpPool`, но для ammo.
- `src/game.js` — в `init()` вызвать `seedAmmoPool(this, AMMO_POOL_TARGET)` после `seedCoinPool`. В `tick()` вызвать `maybeTopUpAmmoPool(this, now)` рядом с `maybeTopUpPool`.
- Клиентский рендер: расширить item render в `public/js/render.js` (посмотрю как сейчас рендерятся coins — добавлю ammo-box). Цвет берётся из `BRANCH_COLORS` (зелёный/синий/красный).
- Протокол: `EV.PICKUP` уже сериализуется — добавить поля `ammoType`/`amount` в существующий event.

**Acceptance**:
- Smoke `tests/smoke.js` после фикса: на карте появляется ≥1 ammo pickup каждого типа за 30 сек.
- Новый `tests/ammo_pickup.js`: unit-тест на `makeAmmoPickup` (shape) + integration test (создаём game, спавним pickup рядом с игроком, проверяем `inventory`).
- Manual: зайти в игру → дождаться ammo → проехать → в HUD U/P/T счётчик увеличился.

---

### 2. BULLET_LIFE_MS bugfix (BUG-2026-09-06-05)

**Что видит игрок**: heavy танк (5×5, range 48 cells = 1536 px) стреляет — пуля **умирает на ~728 px** (1400 ms × 520 px/s), не долетая до цели на ~50% дистанции. Это самый заметный баг P1.

**Технически**: `src/constants.js:148` — `BULLET_LIFE_MS = 1400` → `BULLET_LIFE_MS = 3000`.

Почему 3000:
- Heavy max range = 48 cells × 32 px = 1536 px.
- BULLET_SPEED = 520 px/s.
- Flight time to max range = 1536 / 520 ≈ **2954 ms** ≈ **2.95 s**.
- Hard-cap 3000 ms даёт safety margin 46 ms — пуля гарантированно долетает до своей `rangePx` (в `bullet.js:stepBullet` сначала проверяется `b.maxDist`, потом `BULLET_LIFE_MS`, так что новый cap не урежет range).
- Также решает edge-case для скоростных ботов (max BULLET_SPEED * 3000 = 1.5x max range — приемлемый hard-cap).
- Per-tier `BULLET_LIFE_MS[tier]` не делаю — это overkill для текущей проблемы; одного constant достаточно.

**Acceptance**:
- `node tests/tiers.js` — все range-related тесты зелёные (если упадёт из-за дальности — увеличу margin).
- `node tests/muzzle_position.js` — без регрессий (muzzle fix не связан).
- Smoke: heavy танк стреляет на 1500 px в пустое поле — пуля долетает, потом исчезает.

---

### 3. Боты тир-микс ammo (REQ-2026-09-06-02)

**Что видит игрок**: боты теперь стреляют смесью U/P/T, как игроки. В stress-логе видно разные `ammoType`. Боты опаснее на дистанции (plutonium sniper).

**Технически**: `src/bot.js#tryFire` — сейчас hardcode `'uranium'`. Расширить: 60% uranium, 25% plutonium, 15% thorium (weighted). Бот по-прежнему skip-ает cost (бесконечный ammo), но визуально его пули разноцветные.

**Acceptance**:
- `tests/bots.js` (или новый `tests/bot_ammo.js`): unit-тест 1000 fires → distribution в пределах ±10% от весов.

---

### 4. XSS audit (BUG-2026-09-06-02)

**Что видит игрок**: ничего — security fix, не user-visible.

**Технически**: `grep -n "innerHTML" public/js/` — проверить все присваивания. Где user-input (chat text, player name) — убедиться что `escape()` уже применён (частично есть). Если где-то `innerHTML = ... ${userVar}` без escape — переписать на `textContent` или `insertAdjacentHTML` с экранированием.

**Acceptance**:
- Новый `tests/hud_xss.js` (или integration): вводим `<img src=x onerror=alert(1)>` в chat → DOM содержит экранированный текст, не HTML.
- `grep -n "innerHTML" public/js/hud.js` — каждое место либо содержит `escape(...)` либо меняется на `textContent`.

---

## 🛡️ Anti-glitch checklist («без глюков»)

Это **обязательные критерии приёмки** для всего спринта, не только для новых фич:

- [ ] **Нет регрессий**: все 28+ существующих тестов зелёные после изменений.
- [ ] **Сервер запускается без warnings** (Node 22, `node --check` на всех 56 .js).
- [ ] **`/api/info`** отдаёт актуальный version (требует restart long-running процесса).
- [ ] **Live server** (`node server.js --port 8090`) поднимается, `GET /` отдаёт 200, WebSocket handshake проходит.
- [ ] **Smoke**: `node tests/smoke.js` — 0 FAIL.
- [ ] **Stress 5 минут** (`tests/stress.js` или `multi_shard_stress.js` если есть время) — без crashes, без утечек памяти > 100MB.
- [ ] **Commit + tag**: каждая завершённая единица = отдельный коммит, `v0.3.1-pre3` тег в конце.
- [ ] **CHANGELOG.md** обновлён (один блок: «GLOW sprint — ammo pickup, BULLET_LIFE_MS, bot ammo mix, XSS audit»).

---

## 🎬 Когда считаем «интересно»

Один субъективный критерий (помимо acceptance):

> **Если дать ссылку на игру человеку, который никогда не играл в MassWar — он задержится дольше 3 минут, не задав вопрос «а где взять ещё красные патроны?».**

Это конкретный bar. Когда выполняется — GLOW спринт готов.

---

## 📋 Что НЕ делаю в этом спринте (явный out-of-scope)

- **God-module refactor** (`src/game.js` 31K → split) — L effort, риск регрессии, не для спринта-1.
- **Mobile controls** — DEFERRED с v0.3.0, не GLOW.
- **Structured logging** (pino/winston) — M effort, dev-only полезность, не для игрока.
- **Vault cap** — L effort, требует design-сессии (70/30 drop vs 100% drop).
- **Minimap zoom** — UX улучшение, не bugfix и не wow.
- **TZ.md world-size reconcile** — 2 строки, делаю в самом конце если время.

---

## 🔖 Tagging

- Коммиты в feature-ветке не нужны (юзер работает в `main`).
- После прохождения всех acceptance: `git tag -a v0.3.1-pre3 -m "GLOW: ammo pickup, BULLET_LIFE_MS, bot ammo mix, XSS audit"`.
- Если что-то блокирует — НЕ тагаю, а откатываю проблемный коммит.

---

> **TL;DR для юзера**: 1 P1 bugfix + 2 wow-фичи + 1 security fix за одну сессию. Smoke + 28 тестов зелёные → `v0.3.1-pre3` тег. Если что-то не успею — отчитаюсь честно.
