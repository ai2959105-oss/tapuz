# bin/ — קבצים בינאריים חיצוניים

הקבצים כאן גדולים ולכן **לא נשמרים ב-git**. אחרי שיבוט (clone) של הריפו צריך להוריד אותם ידנית לתיקייה הזו.

| קובץ | חובה? | למה משמש |
|------|-------|----------|
| `yt-dlp.exe` | ✅ | הורדת סרטונים (שלב 2) |
| `ffmpeg.exe` | ✅ | מיזוג וידאו+אודיו, המרה ל-MP3, חיתוך והמרות (שלבים 2–4) |
| `ffprobe.exe` | ✅ | קריאת מידע על קבצי מדיה |
| `deno.exe` | מומלץ | YouTube דורש מנוע JavaScript; בלעדיו חלק מההורדות עלולות להיכשל |
| `whisper.exe` + קבצי `*.dll` | ✅ לכתוביות | תמלול אוטומטי לכתוביות (שלב 4) |
| `models/ggml-base.bin` | ✅ לכתוביות | מודל התמלול שמוגדר כברירת מחדל (~142MB) |

## הוראות הורדה

### 1. yt-dlp
הורד את הגרסה העדכנית:
https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe
ושמור כ-`bin/yt-dlp.exe`.

### 2. ffmpeg + ffprobe
הורד את הארכיון:
https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip
חלץ, ומתוך התיקייה `ffmpeg-<version>-essentials_build/bin/` העתק את `ffmpeg.exe` ואת `ffprobe.exe` לכאן.

### 3. deno (מומלץ)
הורד את `deno-x86_64-pc-windows-msvc.zip` מ:
https://github.com/denoland/deno/releases/latest
חלץ ושים את `deno.exe` כאן. אם `deno.exe` קיים בתיקייה, תפוז משתמש בו אוטומטית
(`--js-runtimes`). אחרת yt-dlp מחפש deno ב-PATH של המערכת.

### 4. whisper.cpp (כתוביות אוטומטיות)
1. היכנס לרשימת הגרסאות: https://github.com/ggml-org/whisper.cpp/releases
   הגרסה המסומנת "Latest" (למשל `v1.9.6`) מגיעה לפעמים **בלי** קבצים מצורפים — הקבצים
   נמצאים בגרסת ה-build התואמת (תגית בצורת `b5907`). ירדו ברשימה עד הגרסה הראשונה שיש בה Assets.
2. הורד את **`whisper-bin-x64.zip`** (CPU — עובד בכל מחשב Windows 64 ביט).
   לחלופין `whisper-blas-bin-x64.zip` (מהיר יותר במעבדים מסוימים), או גרסת `cuda` אם יש כרטיס NVIDIA.
3. חלץ, ומתוך התיקייה `Release/`:
   - העתק את **`whisper-cli.exe`** לכאן ושנה את שמו ל-**`whisper.exe`**.
     ⚠️ לא `main.exe` — בגרסאות החדשות `main.exe` הוא רק קובץ ריק שמדפיס הודעת "deprecated" ויוצא.
   - העתק לכאן גם את קבצי ה-DLL: `whisper.dll`, `ggml.dll`, `ggml-base.dll`, כל `ggml-cpu-*.dll`, ו-`SDL2.dll`.
     (`ggml-cpu-*.dll` הם גרסאות מותאמות לסוגי מעבדים שונים; whisper בוחר את המתאימה בזמן ריצה.)

### 5. מודלים לתמלול
צור תיקייה `bin/models/` והורד לתוכה לפחות את מודל ה-base:
https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin

שאר המודלים ניתנים להורדה מתוך האפליקציה (עמוד "כתוביות" ← כפתור "הורד" ליד המודל), או ידנית מאותה כתובת:

| מודל | קובץ | גודל | זמן משוער* |
|------|------|------|-----------|
| tiny | `ggml-tiny.bin` | ~75MB | ~1× מאורך הקובץ |
| base | `ggml-base.bin` | ~142MB | ~2× |
| small | `ggml-small.bin` | ~466MB | ~4× |
| medium | `ggml-medium.bin` | ~1.5GB | ~8× |
| large | `ggml-large-v3.bin` | ~3.1GB | ~16× |

\* הערכה שמרנית; במחשבים חזקים התמלול מהיר בהרבה.
לעברית ולערבית מומלץ small ומעלה כשהדיוק חשוב; base מספיק לרוב השימושים.

בגרסה המותקנת (אחרי אריזה) מודלים שמורידים מתוך האפליקציה נשמרים ב-`%APPDATA%\tapuz-models`
(תיקיית Program Files אינה ניתנת לכתיבה). מודלים שנמצאים ב-`bin/models` בזמן האריזה נכללים בהתקנה.

## בדיקה מהירה (PowerShell, מתיקיית הפרויקט)

```powershell
.\bin\yt-dlp.exe --version
.\bin\ffmpeg.exe -version
.\bin\whisper.exe --version
```

## עדכון yt-dlp
אתרי וידאו משנים את המבנה שלהם לעיתים קרובות. אם הורדות מפסיקות לעבוד, עדכן:

```powershell
.\bin\yt-dlp.exe -U
```

## באריזה (שלב 5)
electron-builder מעתיק את התיקייה הזו ל-`resources/bin` של התוכנה המותקנת (ראה `extraResources` ב-`package.json`).

## אריזת ה-installer (`npm run dist`)

כל מה שנמצא ב-`bin/` נארז לתוך ה-installer (חוץ מ-README.md). לפני בנייה ודא שיש:
`ffmpeg.exe`, `ffprobe.exe`, `yt-dlp.exe`, `deno.exe`, `whisper.exe` וכל ה-DLL שלו, ו-`models/ggml-base.bin`.
deno **חובה** לגרסה שמחלקים לסטודנטים, כי בלעדיו הורדה מ-YouTube נכשלת אצל מי שאין לו deno מותקן.

## פונט Heebo לשילוב כתוביות (`bin/fonts/`)

ffmpeg (libass) לא רואה את הפונט שמוטמע באפליקציה, ו-Heebo לא מותקן ב-Windows. לכן "שילוב בווידאו" טוען את
הפונטים מ-`bin/fonts/` (בגרסה המותקנת: `resources/bin/fonts`) דרך `fontsdir`. נדרשים:

- `Heebo-Regular.ttf`
- `Heebo-Bold.ttf`
- `OFL.txt` — רישיון הפונט (SIL Open Font License), חייב להיות מופץ יחד איתו

הורדה: https://fonts.google.com/specimen/Heebo (כפתור "Get font" → קובץ ZIP; משתמשים בקבצים מתוך `static/`),
או ישירות מהמאגר הרשמי: https://github.com/OdedEzer/heebo/tree/master/fonts/ttf

בלי הקבצים האלה השילוב עדיין עובד, אבל libass יחליף את Heebo בפונט מערכת.
Heebo לא כולל אותיות ערביות — טקסט בערבית מצויר בפונט מערכת גם עם הקבצים.
