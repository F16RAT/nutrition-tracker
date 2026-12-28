# Todd's Health & Nutrition Tracker

Static, single-page, mobile-first iPhone PWA for unified Nutrition, Progress, Body Composition, Workouts, and Learn insights. Plain HTML/CSS/JS — no build step, no CDNs.

**Live URL:** https://f16rat.github.io/nutrition-tracker/

## Files
- `index.html` – mobile-first PWA shell, bottom tab bar, auto light/dark styles
- `app.js` – fetches `data.json?t=<timestamp>` and computes all totals, rolling averages, workout progress, and weekly insights client-side
- `data.json` – single source of truth shared by **Nutrition Coach**, **Fitness Coach**, and **Health Coach**
- `sw.js` – service worker (`nt-v4`): network-first with offline cache fallback and automatic old-cache cleanup
- `manifest.json`, `icon-180.png`, `icon-512.png` – Add to Home Screen
- `add_meal.py` – helper to append a meal/items to a date (positional arguments preserved)

## Privacy Rule
This GitHub Pages site is public. **Never** commit progress photos, photo uploads, medical lab PDFs, or sensitive medical notes to this repository.

## Shared `data.json` Schema
All new fields are optional with clean fallbacks in `app.js`. Format `data.json` with `json.dump(..., indent=1, ensure_ascii=True)` and always `git pull --ff-only` before pushing.

### Top-Level Keys
- `last_updated` (ISO-8601 string)
- `targets` (preserved canonical macro & 35-micronutrient keys)
- `program` *(optional, managed by Health Coach)*:
  - `phase`: `"fat_loss" | "maintenance"`
  - `goals`: `{ dexa_bf_pct: [18, 20], visceral_cm2_max: 100, waist_in_max: 35.5, target_weight_lb: [175, 185], weekly_loss_lb: [0.5, 1.0], maintenance_band_lb: 2.5 }`
  - `activity_targets`: `{ weeklyLiftsTarget: 3, weeklyHiitTarget: 2, weeklyZone2MinTarget: 150, dailyStepsTarget: [8000, 10000] }`
  - `recovery_sessions`: array of `{ date: "YYYY-MM-DD", type: "sauna"|"red_light", duration_min, setting, location, workout_timing: "pre_workout"|"post_workout"|"rest_day"|"standalone", notes }`
  - `body_measurements`: weekly tape protocol `{ frequency: "weekly", timing, units: "inches", baseline_notes, prior_baseline: { waist_navel: 39.1 }, sites: { site: instructions }, entries: [] }`. Each entry is `{ date: "YYYY-MM-DD", waist_navel, chest, shoulders, hips_glutes, arm_right, arm_left, thigh_right, thigh_left, calf_right, calf_left, notes? }`; omit unmeasured sites. Separate from daily weigh-ins and `days[YYYY-MM-DD].waist_in`. The first recorded value for each site is its weekly tape baseline.
  - `scans`: array of `{ date, source: "DEXA"|"Evolt"|"Tanita", weight_lb, bf_pct, fat_lb?, lean_lb?, visceral_cm2?, visceral_rating?, waist_in?, water_pct?, notes? }`
- `days`: object keyed by `YYYY-MM-DD` (America/Phoenix)

### Per-Day Keys (`days[YYYY-MM-DD]`)
**Nutrition Coach (existing + standardized):**
- `day_type`: `"rest" | "lifting" | "golf" | "hard"` (app also reads legacy `type` and normalizes `"lift"` → `"lifting"`)
- `meals`: array of `{ time, name, items: [{ food, qty?, kcal, protein, carbs, fat, fiber, nutrients: {...} }], note? }`
- `notes`: optional string
- `weight_lb`: optional number
- `estimate`: optional boolean

**Body Composition (optional, Health Coach / Nutrition Coach):**
- `waist_in`: optional number
- `tanita`: optional `{ bf_pct, visceral_rating, muscle_lb, water_pct }`

**Fitness Coach (optional):**
- `steps`: number (target 8,000–10,000)
- `activeMinutes`: number
- `zone2Minutes`: number (115–130 bpm)
- `activeCalories`: number (Apple Watch active kcal)
- `totalCalories`: number
- `workouts`: array of:
  - `type`: `"strength" | "hiit" | "zone2" | "walk" | "mobility" | "hotel" | "other"`
  - `label`: string (e.g. `"Day 2: Upper + Hinge"`)
  - `location?`: `"EOS" | "Hotel" | "Outdoor" | "Airport" | "Home"`
  - `durationMin`: number
  - `activeCalories?`, `totalCalories?`, `avgHr?`, `maxHr?`, `distanceMi?`, `zone2Min?`, `mobilityMin?`: numbers
  - `coreDone?`: boolean
  - `lifts?`: array of `{ exercise, sets: [{ reps, weight }], notes? }`
  - `notes?`: optional string

## Adding a Meal via CLI
```bash
python3 add_meal.py 2026-10-28 "18:45" "Dinner" items.json --note "chili at parents'"
echo '[{"food":"1 glass red wine","kcal":125,"protein":0.1,"carbs":4,"fat":0,"fiber":0,"nutrients":{"potassium_mg":187}}]' | python3 add_meal.py 2026-10-28 18:45 Dinner -
```

## Run Locally
`python3 -m http.server 8000` then open http://localhost:8000/ (supports `?d=YYYY-MM-DD` and `?tab=today|progress|body|recovery|measurements|workouts|learn`).
