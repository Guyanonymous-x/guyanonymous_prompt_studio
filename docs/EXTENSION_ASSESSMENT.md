# Prompt Studio as a WebUI extension: assessment

Date: 2026-11-26. Covers Prompt Studio v3.4. This is a report only. Nothing in the app was changed.

Sources: the app file and docs in this repository, plus current source on GitHub: Forge Neo (`Haoming02/sd-webui-forge-classic`, branch `neo`), Forge (`lllyasviel/stable-diffusion-webui-forge`), reForge (`Panchovix/stable-diffusion-webui-reForge`), SD.Next (`vladmandic/sdnext`), A1111 (`AUTOMATIC1111/stable-diffusion-webui`), `adieyal/sd-dynamic-prompts` and its Forge Neo fork `abzaloff/sd-dynamic-prompts`, `AUTOMATIC1111/stable-diffusion-webui-wildcards`, `eduardoabreu81/sd-wildcard-composer-neo`, and the Forge Neo extension index (`eduardoabreu81/forge-neo-extensions/index.json`). No WebUI was installed or run.

---

## Short answer

- **Recommended for Forge Neo:** build it in two pieces.
  1. **First:** a Python **prompt-time resolver** for the Studio's syntax, shown as a small accordion in txt2img and img2img. Paste a Studio template into the normal prompt box, and every image in a batch gets its own picks from the WebUI seed. A given seed gives the same prompt as the Studio does with that seed.
  2. **Then:** a **Prompt Studio tab** that runs the existing HTML file in an iframe. A small Python file API reads the WebUI wildcards folder from the server, and a **Send to txt2img** button fills in the prompt.
- **Don't** rewrite the UI in native Gradio. It is the most work, it loses the parts that make the Studio good, and Forge Neo is already working on a Gradio 6 branch that would break it.
- The Studio's engine (about 430 lines, with no page code) is the part worth sharing. The standalone file stays the single source of the UI. The Python resolver copies the engine, and a shared set of test cases keeps the two in step.
- **Dave's decisions (second round) are in section 7.** Where they differ from earlier sections, section 7 wins: the extension gets its own folder and repository, both send choices are offered, there is a generation queue and a switchable list of wildcard folders, Dynamic Prompts is handled per generation, and SD.Next is out of scope for now.

---

## 1. The platforms today

| | Forge Neo | Forge (lllyasviel) | reForge | A1111 | SD.Next |
|---|---|---|---|---|---|
| Status | Very active (pushed 2026-11-23) | Dormant (last push 2025-07) | Slow (last push 2026-04) | Slow (v1.10.1, 2025-02) | Very active (pushed 2026-11-26) |
| Gradio | **4.40.0** (`gradio6` branch in progress) | 4.40.0 | 3.41.2 on `main`; Gradio 4 on other branches | 3.41.2 | 3.43.2 |
| Python | 3.13 recommended | 3.10 | 3.10–3.12 | 3.10 | 3.10–3.13 |
| Built-in wildcards | **None** | None | None | None | **Yes** (`__file__` and `{a\|b}`, on by default) |
| Extension index | Its own index (third-party, `forge-neo-extensions`) | A1111 index | A1111 index | A1111 index | Its own index |

All five use the same extension layout and the same Python hooks, so one extension can cover them. The differences are the Gradio version (3.4x vs 4.40, soon 6 on Neo) and SD.Next's own wildcard code.

### How an extension is built (all forks)

An extension is a git repository cloned into `extensions/`. **Install from URL** clones the repository root.

- `scripts/*.py`: loaded at start-up. A class based on `scripts.Script` adds controls to txt2img and img2img. If `show()` returns `scripts.AlwaysVisible`, it is drawn as an accordion (Forge Neo uses `InputAccordion`, a collapsed panel with an on/off tick box in its title).
- `script_callbacks.on_ui_tabs(fn)`: `fn` returns `[(gr.Blocks, "Title", "elem_id")]` and the WebUI adds a **tab of its own**.
- `script_callbacks.on_app_started(fn)`: `fn(demo, app)` gets the FastAPI app, so an extension can add its own web routes (for example `/prompt-studio/...`).
- `script_callbacks.on_ui_settings(fn)`: adds a section under Settings.
- `javascript/*.js` and `*.mjs`: every file is added to the WebUI page (checked in Forge Neo's `modules/ui_gradio_extensions.py`). A root `style.css` is also added to the page.
- `install.py`: runs at start-up to install pip packages. The Studio resolver needs none (standard library only).
- `metadata.ini`: can say a script must run before or after another one. Forge Neo sorts scripts with a topological sort and also lets the user reorder callbacks in Settings.

### When prompts can be changed (Forge Neo `modules/processing.py`)

1. `before_process(p)`: runs before `p.setup_prompts()`. `p.all_prompts` doesn't exist yet. Only `p.prompt` (one string) can be changed, so every image would get the same picks.
2. `p.setup_prompts()` builds `p.all_prompts` (one per image), then `p.all_seeds` is filled.
3. **`process(p)`**: runs after both. This is where `sd-dynamic-prompts` and `stable-diffusion-webui-wildcards` replace each `p.all_prompts[i]` using `p.all_seeds[i]`. The Studio resolver belongs here too, for `all_prompts`, `all_negative_prompts` and the Hires. fix prompts (`all_hr_prompts`, `all_hr_negative_prompts`).
4. `before_process_batch` / `process_batch`: per batch, too late to change seeds, fine for logging.

The original template can be written into the image's infotext (`p.extra_generation_params`), as the A1111 wildcards extension does with "Wildcard prompt". Then PNG Info, plus the seed, gives back both the template and the exact picks.

---

## 2. What carries over, what needs rewriting, what can't be done

### Carries over almost as it is

| Part | Why |
|---|---|
| **The whole UI inside an iframe** | The page is plain HTML, CSS and JS with no build step and no outside libraries. An iframe served by the extension runs it unchanged. |
| **The engine** (`parse`, `evaluate`, counting, enumeration; lines ~600–1030) | It touches no page elements. It already reads files through a small interface: an entry's `src` only needs a `text()` or `getFile()` method (`readEntryText`). A server-backed entry slots in with almost no engine change. |
| **Seeded random generator** (`xmur3` + `mulberry32`) | Pure 32-bit maths. Can be copied exactly into Python. See "Seeds" below. |
| **Exports, history, tabs, versions, projects, presets, model profiles** | Run in the page. Downloads from an iframe work. |
| **Wildcard folder layout** | Plain `.txt` files, one option per line, subfolders: the same layout Dynamic Prompts and the A1111 wildcards extension use. One folder can serve all of them. |

### Needs rewriting or adapting

| Part | What changes |
|---|---|
| **File System Access folder pickers** (`showDirectoryPicker`, handles stored in IndexedDB, `createWritable`) | Inside the WebUI the right source is the server's own wildcards folder, read by Python. Add a "server" source next to the existing folder, fallback and demo sources: Python lists the files (`/prompt-studio/list`), and the page reads each file when it needs it (`/prompt-studio/read?path=...`). This also works when the WebUI runs on another PC with `--listen`, where a browser picker would only see the wrong machine's disk. Saving (wildcard edits, templates, exports) becomes a write route limited to allowed folders, or stays as browser downloads. The pickers can stay for local use, because they still work in a same-origin iframe on `localhost`. |
| **Content-security rule** (`default-src 'none'`, which blocks every request) | Two ways. **(1) Keep the rule exactly as it is.** The page talks to the WebUI page around it with `postMessage`, which the rule doesn't block, and the extension's `javascript/*.js` in the WebUI page makes the requests. **(2)** The extension serves a copy with `connect-src 'self'` added, so the page may only call its own server. Option 1 keeps the privacy promise word for word and lets the very same file run in both places, so it is the better choice. |
| **localStorage / IndexedDB state** | Works, but browser storage belongs to an origin. The standalone file (`file://`) and the WebUI (`http://127.0.0.1:7860`) each keep their own tabs, history, versions, projects and presets. They don't share them. Options: (a) accept it and use the existing project and preset Export / Import to move things; (b) later, store state through the file API in a JSON file in the extension folder, so it also survives a browser change. Keys should get a prefix so they don't mix with the WebUI's own localStorage (the WebUI page uses the same origin). |
| **Seed** | The Studio seed is a 32-bit number. WebUI seeds are also integers up to 4,294,967,295 (`p.all_seeds[i]`, after `-1` has been turned into a real seed). So the Python resolver can use the image's seed directly as the Studio seed. Result: the same template, files, options and seed give the **same prompt** in the Studio and in the WebUI. Batches already work: image *i* gets `seed + i`. Two points: (1) the Studio seeds the prefix, suffix and negative separately (`seed|pre`, `seed|suf`, `seed|neg`), and the port must copy that; (2) add an option "Wildcard seed: image seed / fixed seed / same for whole batch", like Dynamic Prompts and the wildcards extension offer. |
| **Options** (`opts.inline`, `weights`, `vars`, `comments`, `onePara`, `tidy`) | The resolver needs the same switches (in its accordion or in Settings). The Studio's defaults have inline choices and weights **off**. If the resolver's defaults differ, the same seed gives a different prompt, so the defaults must match and be clear. |
| **Token gauge** | Can stay as it is (estimates). In the WebUI it could later ask the real token counter for the loaded model, which is more accurate than the page can be offline. |

### Can't be done, or not well

- **Live sample tree, click to re-roll, locks, peek, drag-resizable panels as native Gradio.** Possible only with large custom JS. A native rewrite would lose most of what makes the Studio useful.
- **Running the JS engine at generation time.** The WebUI runs Python. There is no JavaScript engine on the server, so the resolver must be a Python copy, not the same code.
- **Resolving in the browser before Generate** (a JS hook on the Generate button). It can't give each image in a batch its own picks from the real seed, because seed `-1` is only turned into a number on the server. Fine for "send one fixed prompt", not for batches.
- **The standalone file talking to a running WebUI directly.** Its content-security rule blocks all requests (and a `file://` page couldn't call `localhost` easily anyway). The standalone file can only hand prompts over via the clipboard, or by opening the WebUI with the prompt in the address's `#` part (never sent to the server; extension JS would read it). The clipboard is simpler.
- **Sharing browser state automatically** between the standalone file and the WebUI tab (see above).

---

## 3. Options compared

Effort is rough, in working days of Claude sessions with Dave testing, and assumes Forge Neo first.

### (a) Embed the existing HTML in a tab (iframe) plus a small Python file API

`on_ui_tabs` adds a "Prompt Studio" tab containing `gr.HTML('<iframe src="/prompt-studio/app" ...>')`. A `<script>` inside `gr.HTML` doesn't run (in Gradio 3 or 4), so an iframe is the way. `on_app_started` adds routes: the app page, list files, read a file, and later write a file. A **Send to txt2img** button hands the prompt (and negative, and optionally seed) to the WebUI page through `postMessage`, and the extension JS fills the txt2img boxes.

- **Pros:** every Studio feature on day one. Barely touches Gradio (one `gr.HTML`), so it should survive Forge Neo's move to Gradio 6. The same HTML file serves both versions. Works on all five WebUIs.
- **Cons:** looks like the Studio, not like the WebUI (it can follow light and dark). Its storage is separate from the standalone file's. On its own, it sends a fixed prompt, so each image in a batch gets the same text unless (c)'s resolver is also installed.
- **Watch:** the routes added through `on_app_started` are **not** covered by `--gradio-auth`. With `--listen` on a network, anyone who can reach the port could read the files those routes serve, and could write too if there is a write route. So: read-only by default, only inside the wildcards folders, no `..` paths, writes off unless switched on in Settings, and possibly only for requests from `127.0.0.1`.
- **Effort:** 2–4 days for read-only plus Send to txt2img. 1–2 more for safe writing and server-side save folders.

### (b) Native Gradio UI rewrite

Rebuild the editor, file list, sample panel and cards as Gradio components in Python.

- **Pros:** looks native and fits WebUI themes and layout. Easy access to WebUI internals.
- **Cons:** most work by far. Gradio has nothing like the coloured editor with autocomplete, the clickable sample tree, the right-click menus or the draggable splitters, so each needs custom JS on top. Every change in the standalone file would have to be done twice. Gradio 3.41 (A1111, reForge), 4.40 (Neo, Forge) and 6 (Neo, soon) differ a lot, so it would need several versions or would break.
- **Effort:** 4–8+ weeks for a weaker copy, plus ongoing upkeep.

### (c) Light companion: a prompt-time resolver plus a way to send prompts

An `AlwaysVisible` script ("Prompt Studio wildcards" accordion) with an Enabled tick box, the wildcards folder, the Studio's syntax switches and a seed mode. In `process()` it resolves each `p.all_prompts[i]` (and negatives, Hires. fix prompts) with `p.all_seeds[i]` using a Python copy of the engine, and writes the template into infotext. The standalone Studio stays as it is. Prompts get from it to the WebUI by copy and paste (already there: copy button, Ctrl+C).

- **Pros:** small, few moving parts, almost no Gradio (a few plain controls in an accordion), standard library only. Real per-image variety in batches. Same picks as the Studio for the same seed. Works with the WebUI's own batch count, X/Y/Z plot ("Prompt S/R" on the template) and the API. No browser storage issues because nothing moves.
- **Cons:** the template is written in the Studio and pasted across, with no live preview inside the WebUI. A second copy of the engine to keep in step (managed with shared tests, see section 5). Has to live alongside Dynamic Prompts (section 4).
- **Effort:** 3–5 days, including the shared parity tests. Basic `__file__` and `{a|b}` first, then variables, pick-several and weights.

### Comparison

| | (a) iframe tab | (b) native Gradio | (c) resolver |
|---|---|---|---|
| Studio features in WebUI | All | Some | None (generation only) |
| Per-image picks in batches | No (unless with c) | Possible | **Yes** |
| Same result as standalone for a seed | n/a (sends text) | Hard | **Yes** (with tests) |
| Exposure to Gradio changes | Low | **High** | Low |
| Works on A1111 / Forge / reForge / SD.Next | Yes | Separate builds | Yes (SD.Next: switch its wildcards off) |
| Upkeep when the Studio changes | None (same file) | Double work | Only when syntax changes |
| Rough effort | 2–6 days | 4–8+ weeks | 3–5 days |

**(a) and (c) fit together.** (c) does generation, and (a) brings the editor into the WebUI. Together they cover everything (b) would, for a fraction of the work.

---

## 4. Overlap and clashes with other wildcard handling

### Forge Neo has no built-in wildcard handling

Forge Neo's source has no wildcard code (checked: no wildcard files in the tree, nothing in `processing.py`, `scripts.py` or `script_callbacks.py`). Neither do A1111, Forge or reForge. Forge Neo's own `prompt_parser.py` handles `(word:1.2)`, `[a:b:0.5]` and `[a|b]` alternation, which don't clash with the Studio's syntax (the Studio only uses `|` inside `{...}`).

In Forge Neo's extension index, the wildcard options are:

- **Dynamic Prompts Neo** (`abzaloff/sd-dynamic-prompts`): a fork of `sd-dynamic-prompts` fixed for Neo and Python 3.13. The original `adieyal/sd-dynamic-prompts` hasn't changed since 2024-07.
- **Wildcards** (`AUTOMATIC1111/stable-diffusion-webui-wildcards`): about 50 lines. Swaps `__name__` for a random line, seeded from the image seed. No nesting. Not changed since 2024-08.
- **Wildcard Composer Neo** (`eduardoabreu81/sd-wildcard-composer-neo`): a Category → Item picker accordion that inserts `__tags__` and leaves resolving to Dynamic Prompts. It is a useful model for the Neo accordion code (`InputAccordion`, JS writes into the prompt box), and also shows there is demand for exactly this kind of helper.

**SD.Next** is the exception. It has its own wildcards, **on by default** (`modules/styles.py`): `__name__` from `wildcards_dir` (found by full path or by file name alone), `{a|b}` with weights written **after** the option (`{white:0.6|green:0.2}`), and `#` cuts a line anywhere, not only at the start.

### The Studio's syntax next to Dynamic Prompts

The Studio's syntax was clearly modelled on Dynamic Prompts, which helps and hurts: most of it looks the same, but some of it means something different.

| Syntax | Studio | Dynamic Prompts | Clash? |
|---|---|---|---|
| `__file__`, `__dir/file__` | Random line. A bare name also finds the file in any subfolder (`__hair__` → `people/hair.txt`). | Random line. Needs the path or a glob (`__*/hair__`). | **Partly.** Bare names that only the Studio finds become "missing" in DP. |
| `{a\|b\|c}` | Only when **Inline choices** is on (off by default). Otherwise left as text. | Always on. | Only if the Studio has it off and the text has literal braces. |
| `{2-3$$, $$a\|b\|c}`, `{2$$__file__}` | Pick several. | Same. | No. |
| `3:: text` inside `{...}` | Weight (when **Weighted options** is on). | Same (`{0.5::a\|1::b}`). | No. |
| `3:: text` as a line in a `.txt` file | Weight. `0::` switches the line off. | **Not supported**: the `3:: ` is printed as text (DP weights only in YAML or inside `{}`). | **Yes.** |
| `${name=__a__}` then `${name}` | Picked **once**. Every use prints the same value. | **Re-picked at each use** unless written `${name=!__a__}`. | **Yes, and quietly.** Same text, different meaning: in DP, a name meant to match in the prompt and on a sign would differ. |
| `__file$name__` | Pick, remember as `name`, print. | Not DP syntax: looks for a file called `file$name`. | **Yes.** |
| `$$` (literal `$`) | Yes, when variables are on. | Not in that sense. | Minor. |
| `# comment` in files | Lines starting with `#` (optional). | Same. | No. SD.Next cuts at any `#`. |
| Prefix / suffix / negative chosen separately | Yes, own seeds. | n/a | Only matters for matching seeds. |

### What happens if both run

Both work in `process()` on `p.all_prompts`, so whichever runs first wins:

- **Studio resolver first:** it resolves everything, so no `__` is left and Dynamic Prompts or Wildcards do nothing to it. Safe.
- **Dynamic Prompts first:** it resolves the parts it knows using its own meaning (variables re-picked at each use, `3::` lines printed, `__file$name__` missing), and the Studio resolver gets nothing useful. Wrong results with no error.

So the extension should:

1. Ask to run **before** `sd-dynamic-prompts` and `stable-diffusion-webui-wildcards` (`metadata.ini` order, plus a note about Forge Neo's callback order setting).
2. When its accordion is **on**, resolve fully and leave nothing for the others. When it is **off**, do nothing at all, so Dynamic Prompts users lose nothing.
3. Warn once in the console and the infotext if Dynamic Prompts is also enabled for the same image.
4. On SD.Next, say clearly to turn off **Settings → Wildcards** (or have the resolver run before it), because its `{a:0.6|b}` weights and `#` rule differ.

**Optional later:** a "Dynamic Prompts compatible" switch in the Studio (variables re-picked at each use, a warning on `__file$name__` and `3::` lines) for people who want templates that work in both. Not needed for the first version.

---

## 5. Recommended path for Forge Neo

### Stage 1: resolver accordion (first useful version, about 1 week)

Goal: paste a Studio template into txt2img and get Studio-correct, per-image picks.

1. New extension skeleton: `scripts/prompt_studio.py`, `prompt_studio/engine.py` (the Python copy of the engine), `metadata.ini`. No `install.py` needed.
2. Engine port, in order: `__file__` with subfolders and bare-name lookup → nested files → `# comments` → `{a|b}` → `3::` weights (lines and options) → `{n-m$$sep$$...}` → `${name=...}`, `${name}`, `__file$name__`, `$$` → `finalize` (one paragraph, tidy). Same depth limit (30), same "missing / empty / circular" markers.
3. Seeds: exact Python copies of `xmur3`, `mulberry32`, `pickIndex`, `pickWeighted`, with the same position keys (`/file#1[3]/...`). Per image: `p.all_seeds[i]`. Option: same seed for whole batch.
4. Accordion: Enabled, wildcards folder (defaults to the folder Dynamic Prompts uses if found, else `extensions/<this>/wildcards`, with a Settings field to point it at Dave's Studio folder), the six syntax switches with the **Studio's defaults**, a Rescan button.
5. Writes "Studio template" (and negative template) into infotext, so PNG Info + seed brings the template back.
6. File reading cached by modification time, so big libraries stay fast.
7. **Parity tests** (the key to staying in step): a `tests/vectors.json` file of cases {small wildcard files, template, options, seed → expected prompt}. The expected results come from the **JS engine** (a small test page in this repo, run in the browser). A Python test runs the same cases against `engine.py`. Any engine change in the HTML adds or updates cases, and both must pass.

### Stage 2: Prompt Studio tab (about 1 week)

1. `on_ui_tabs`: a "Prompt Studio" tab with an iframe filling the tab.
2. `on_app_started`: `/prompt-studio/app` serves **the same `guyanonymous_prompt_studio.html`**, plus read-only `list` and `read` routes limited to the wildcards folder (safety rules in section 3a).
3. In the HTML (one small addition that also ships in the standalone file): a "host" mode. When the page finds itself in the WebUI iframe (a `postMessage` handshake), it adds a **WebUI folder** source and a **Send to txt2img / img2img** button. The content-security rule stays exactly as it is, because all requests go through the WebUI page.
4. Send to txt2img sends the **template** (to be resolved at generation by stage 1, so batches vary), or the **resolved sample with its seed** (exact image of the sample shown), the user's choice. Negative goes to the negative box.
5. Studio storage keys get a prefix. Projects and presets move between standalone and tab with the existing Export / Import.

### Stage 3: extras (pick as wanted)

- **Saving inside the WebUI:** write routes for wildcard edits, templates and exports into allowed folders (off by default, on in Settings).
- **Batches straight to generation:** send a Studio batch, sweep or all-prompts export as a list of prompts the WebUI generates one by one (like the built-in "Prompts from file" script), each with its seed.
- **Real token counts:** use the WebUI's token counter for the loaded model instead of estimates in the gauge.
- **Model presets from the WebUI:** fill the Studio's model and frontend from the loaded checkpoint.
- **History linked to images:** keep the template and seed with each generated image and restore them in the tab.
- **Shared state file:** save tabs, projects and presets through the file API so they survive browser changes.
- **Other forks:** test on A1111 and reForge (Gradio 3.41) and SD.Next (Gradio 3.43, turn its wildcards off); list it in the A1111 index and the Forge Neo index.
- **Dynamic Prompts compatible mode** in the Studio (section 4).

### What can be shared with the standalone file

| Shared | How |
|---|---|
| The **UI** | The extension serves the same HTML file. One copy in the repository, no build step. Host mode only switches on inside the WebUI. |
| The **syntax and its meaning** | Kept in step by the shared `tests/vectors.json`: the JS engine makes the expected results, and the Python engine must match them. |
| **Docs** | One syntax section in `docs/GUIDE.md`, linked from the extension README. |
| **Version number** | The extension uses the Studio's version (v3.5 for the first release with host mode), and its own changelog lines go in `CHANGELOG.md`. |

**Repository:** the WebUI installs an extension by cloning a repository's root, with `scripts/` at the top. Two choices:

1. **Same repository:** add `scripts/`, `javascript/`, `prompt_studio/`, `metadata.ini` to this repo's root. Install from URL then works straight from `Guyanonymous-x/guyanonymous_prompt_studio`, and the app, engine and tests stay together. The GitHub Pages site keeps working. Things to avoid: a root `style.css` (the WebUI would add it to every page), and any `.js` in `javascript/` other than the extension's own file. The clone is small (about 2 MB).
2. **Separate repository** (for example `sd-webui-prompt-studio`) that copies in the HTML at each release. Cleaner, but the two can drift apart.

The first is simpler to keep in step and is the recommendation, unless Dave wants the WebUI side kept apart.

---

## 6. Risks and open questions

- **Gradio 6 on Forge Neo.** The `gradio6` branch exists (commits on 2026-11-03). Both recommended pieces use very little Gradio, but check the accordion and `gr.HTML` there before release.
- **Script order** against Dynamic Prompts must be tested in a real Forge Neo, not only read from source.
- **`--listen` setups:** the file routes need the safety rules in section 3a.
- **Parity edge cases:** Python and JS differ on string sorting, Unicode case folding and float maths. The engine only uses `toLowerCase`, 32-bit integer maths and simple floats, so this is manageable, but the shared tests must cover non-English file names and weights like `0.3::`.
- **Questions for Dave:**
  1. Same repository or a separate one for the extension? **Changed 2026-11-26 (second round): its own folder, `Z:\GuysApps\Guyanonymous-Forge-Neo-Prompt_Studio`.** See section 7.
  2. Does he use Dynamic Prompts in Forge Neo today, and with the same wildcards folder? **2026-11-26 (second round): other users may have Dynamic Prompts installed too.** Warn, give a clear way to avoid conflicts, and list its folder. See section 7.
  3. Should Send to txt2img send the template or the exact sample? **2026-11-26 (second round): offer both**, plus adding the exact sample to a generation queue. See section 7.

---

## 7. Decisions, second round (2026-11-26)

Dave's answers:

1. The extension lives in **`Z:\GuysApps\Guyanonymous-Forge-Neo-Prompt_Studio`**, not in this repository.
2. Users may have **Dynamic Prompts** installed. Warn them and give them a clear way to avoid conflicts.
3. **Send** offers **both** choices: template and exact sample.
4. The exact sample can also be **added to a queue** of images to generate.
5. Users can **add their own wildcard folders and switch between them**. If Dynamic Prompts or the basic Wildcards extension is installed, its folder is added to that list automatically.
6. **SD.Next is out of scope** for now. The SD.Next notes in sections 1–4 stay as background only.

### 7.1 Own folder and repository

- The extension is its own git repository in `Z:\GuysApps\Guyanonymous-Forge-Neo-Prompt_Studio`. The suggested GitHub name is `Guyanonymous-x/Guyanonymous-Forge-Neo-Prompt_Studio`, so Install from URL works. Its root holds `scripts/`, `javascript/`, `prompt_studio/` (the Python engine and routes), `metadata.ini`, `README.md` and `CHANGELOG.md`, with no root `style.css`.
- **Keeping it in step with the standalone app:**
  - This repository (the app) stays the single source of the HTML file and of the parity test cases (`tests/vectors.json`, made by the JS engine).
  - A small sync script in the extension (for example `tools/sync_from_studio.ps1`) copies `guyanonymous_prompt_studio.html` and `tests/vectors.json` from `Z:\GuysApps\Guyanonymous_prompt_studio` into the extension. It records the app version and git commit they came from in a small `studio_source.json`.
  - A git submodule won't do, because the WebUI's Install from URL doesn't fetch submodules. Copying is the reliable way.
  - The Python tests run against the copied cases. If the copied HTML is newer than the cases the Python engine passes, the tests fail, so the two can't drift silently.
  - The extension's version follows the app's (for example app v3.5 → extension v3.5.x). The app's README links to the extension.
- The host-mode code (handshake, server folder source, Send and Queue buttons) still goes into the app's HTML file, because the iframe serves that file. It stays switched off when the file is opened on its own.
- This session's folder guard doesn't cover the new folder yet. Building it will need that folder approved.

### 7.2 Send: both choices

The Studio tab gets three buttons (and the same three in the Sample panel's right-click menu):

| Button | What happens |
|---|---|
| **Send template** | The template goes into the txt2img (or img2img) prompt box, with the Studio resolver switched on. Each image in a batch gets its own picks from its seed. |
| **Send exact sample** | The resolved prompt goes into the prompt box, the sample's seed into the seed box, and the negative into the negative box. The Studio resolver is switched off for it, so nothing is resolved again. That generation gives exactly the sample shown. |
| **Add to queue** | See 7.3. |

A small choice under the buttons sets txt2img or img2img. Prefix, suffix and negative are included as the Studio shows them in "Exactly what gets saved".

### 7.3 Generation queue

Forge Neo has no queue of its own (checked: nothing in its source). Its generation lock does serve waiting jobs in order (a FIFO lock), which helps.

**Queue extensions that work with Forge Neo (checked 2026-11-26 on GitHub; none tested in a real Forge Neo):**

| Extension | State | Notes |
|---|---|---|
| **Agent Scheduler (bluelovers)**, `bluelovers/sd-webui-agent-scheduler` | Very active: 68 commits since 2026-08, last 2026-11-20. Marked for Neo in its index. 0 stars (new). | A fork of the original Agent Scheduler with a compatibility layer for A1111 and Forge Neo (Gradio 3 and 4, Pydantic, module moves, Neo's compact layout). **Best maintained.** |
| **Agent Scheduler Neo (cataclisma)**, `cataclisma/sd-webui-agent-scheduler-neo` | One port in 2026-03, nothing since. Marked for Neo. 13 stars. | Ported to Gradio 4 for Neo 2.15, with a fix for the Enqueue button. More users, but may fall behind newer Neo versions. |
| Agent Scheduler (original), `SipherAGI/sd-webui-agent-scheduler` | Last change 2025-01. 691 stars. | Built for A1111 and Gradio 3. Not for Neo. |
| Web UI client queue, sd-queue | Last changes 2024. | Old. Not for Neo. |

Agent Scheduler adds an **Enqueue** button next to Generate. It saves all the current txt2img or img2img settings (other extensions' settings included) as a task. It also adds a queue tab with pause, resume, reorder and history, and an API (`/agent-scheduler/v1/queue/txt2img`).

**What this means for the Studio:** if Agent Scheduler is installed, **Add to queue** can simply do **Send exact sample** and then press Agent Scheduler's Enqueue button. The task then keeps every txt2img setting, and the queue, history and pause controls come for free. The Studio's own queue (below) stays for users without Agent Scheduler, so the extension never depends on it. How the choice is made automatically is in section 7.7.

**Recommended design: a queue the extension keeps itself, run by its own script.**

- **Add to queue** sends the exact sample (prompt, negative, seed) to the server, which keeps the queue in memory. Optionally it also writes the queue to a small file, so it survives a restart.
- The extension adds a script, **"Prompt Studio queue"**, to txt2img's **Script** list. When it is chosen and you press Generate, it uses the current txt2img settings (model, sampler, steps, size, Hires. fix, ControlNet and other extensions' settings) and makes one image per queued item, with that item's prompt, negative and seed. The built-in "Prompts from file or textbox" script works the same way, and its approach can be copied.
- **Items added while the queue is running are picked up.** The script takes the next item from the server's list each time round, rather than a fixed list taken at the start, so you can keep adding samples from the Studio tab while images are being made. The progress count goes up as items are added.
- Images appear in the normal txt2img gallery and outputs folder, with normal infotext. Interrupt and Skip work as usual.
- The Studio tab shows the queue: count, list, remove, reorder, clear, and "keep after run" (off by default; items are removed once made).

**Other ways, and why not first:**

- *Fill the built-in "Prompts from file or textbox" script and press Generate from JS.* Less code, but it depends on that script's UI and element ids. It adds its prompt to whatever is in the main prompt box, and it can't take items added during a run.
- *A background worker that generates without the txt2img page.* A real background queue, but it would have to copy every txt2img setting, other extensions' settings included, which can't be done reliably, and its images wouldn't show in the gallery. Possible much later.
- *Rely only on Agent Scheduler.* Used when installed (see above), but not required: the Neo forks are young and one person each looks after them.

**Effort:** about 3–4 days on top of stage 2.

### 7.4 Wildcard folder list

- The extension keeps a **list of wildcard folders**, each with a label, a path and where it came from. It is stored in a JSON file in the extension folder (for example `prompt_studio_folders.json`), so it survives updates to the WebUI settings.
- **Found automatically at every start**, marked with where they came from:
  - **Dynamic Prompts:** its Settings value `wildcard_dir` if set, otherwise `wildcards` inside its own extension folder. It is found by looking for its script, so it doesn't matter what its folder is called (the original or the Neo fork).
  - **Wildcards (basic extension):** the `--wildcards-dir` command-line flag if given, otherwise `wildcards` inside its extension folder.
  - Folders found automatically can be hidden but not deleted. They come back with their current path if the other extension's setting changes.
- **Added by the user:** Add folder (path), Rename, Remove. With `--listen` on a network, adding folders is allowed only from Settings or from `127.0.0.1`, because the file routes serve anything on the list.
- **Switching:**
  - The txt2img/img2img accordion has an **Active folder** drop-down.
  - The Studio tab has the same list as a new source. Switching reloads the file list, like choosing another folder in the standalone app.
  - The folder used is written into the image's infotext (label and path), so the image can be repeated later.
- **Only one folder is active at a time** (as asked). Using several folders at once, with a rule for which wins when two have the same file name, could come later.
- Dynamic Prompts folders may also hold `.yaml` and `.json` wildcards, which the Studio doesn't read. The list shows how many such files a folder has, so a missing wildcard isn't a mystery.
- The file routes serve **only folders on this list**, read-only unless saving is switched on (section 3a's safety rules).

### 7.5 Dynamic Prompts: warnings and how to avoid conflicts

Facts that shape this:

- Dynamic Prompts is **on by default** once installed. Its "Dynamic Prompts enabled" tick box starts ticked.
- It and the Studio resolver both change the prompts in the same step (`process`), so whichever runs first wins (section 4).
- The basic Wildcards extension has no on/off switch at all.

**Recommended handling: one resolver per generation**

1. **The Studio accordion on means Dynamic Prompts off for that generation.** In `before_process`, which runs before any script's `process`, the Studio script finds Dynamic Prompts among the active scripts and sets its *enabled* value to off for this one generation only. Dynamic Prompts then skips that generation, and the user's own settings are unchanged. This works whatever order the scripts load in. It relies on Dynamic Prompts' first setting being its on/off box, so the extension checks that when it starts and falls back to step 3 if it isn't.
2. **The Studio accordion off means the Studio does nothing**, and Dynamic Prompts works as usual.
3. **If Dynamic Prompts can't be switched off safely:**
   - The Studio still asks to run first (`metadata.ini`).
   - A red note in the accordion says "Dynamic Prompts is also on: untick it, or turn the Studio off, for this generation".
   - The same warning goes to the console and the infotext.
4. **The basic Wildcards extension:** the Studio runs first and resolves every `__file__` it finds in the active folder. Names it can't find are **left exactly as written** (see 7.9, rule 3), and Wildcards may then fill them from its own folder. That is harmless, because the Studio had nothing to pick for them. The missing names are listed in the console and the infotext, and the accordion shows a note when Wildcards is installed.
5. **Wildcard Composer Neo** (inserts tags, resolves nothing) works with either resolver and needs nothing.
6. **Templates written for Dynamic Prompts:** the accordion's help text and the README list the meaning differences (section 4 table: `${name=...}` reuse, `3::` lines in `.txt`, `__file$name__`, bare names), so people know which resolver a template is written for.
7. **Infotext** records which resolver made the prompt ("Prompt Studio" or "Dynamic Prompts"), so an image can be repeated with the right one.

### 7.6 "Either this or Dynamic Prompts, not both": what would that settle?

**What it would settle:**

- **Script order.** Only one resolver ever runs, so which runs first stops mattering.
- **Silent wrong results.** No template is half-resolved by Dynamic Prompts with its other meaning for `${name=...}`, `3::` lines or `__file$name__`.
- **Testing and support.** One path to test and explain, and no "it worked yesterday" reports when the load order changes.
- **Infotext.** Always clear which resolver made the image.

**What it would not settle, and what it would cost:**

- **It can't be enforced.** An extension can't stop a user from installing another one. The most it can do is refuse to work, or switch the other off, when both are installed.
- **Many users would choose Dynamic Prompts.** It has things the Studio doesn't: YAML and JSON wildcards, Jinja templates, Magic Prompt, combinatorial batches, its Wildcards Manager tab. Tools like Wildcard Composer Neo also depend on it. Asking those users to uninstall it means most of them won't try the Studio.
- **Their old templates and images** made with Dynamic Prompts couldn't be repeated while the Studio is installed.
- **The folder question stays.** Users still want the Dynamic Prompts folder in their list, and section 7.4 does that without needing Dynamic Prompts to run.

**Recommendation:** get the benefits of "either/or" **per generation, not per install** (section 7.5, step 1). For any one image only one resolver runs, chosen by the Studio accordion's tick box. Everything in "What it would settle" is then still settled, and users keep Dynamic Prompts for their other work. A hard "uninstall Dynamic Prompts" rule is worth having only as a fallback, if testing in Forge Neo shows that switching it off per generation is unreliable. Even then, "the Studio refuses to resolve and says why" is kinder than refusing to load.

### 7.7 Choosing the queue automatically

Agreed 2026-11-26: the extension checks which queue system is installed and uses it. If none is installed, it uses its own queue (7.3).

**What both Neo forks of Agent Scheduler have in common** (checked in `bluelovers/sd-webui-agent-scheduler` and `cataclisma/sd-webui-agent-scheduler-neo`):

- the Python package `agent_scheduler` and the script `scripts/task_scheduler.py`;
- the Enqueue buttons `#txt2img_enqueue` and `#img2img_enqueue`;
- the queue API: `/agent-scheduler/v1/queue` (list) and `/agent-scheduler/v1/queue/txt2img` / `img2img` (add). These are always registered and protected by `--api-auth` when it is set.

So one check works for both forks. The original `SipherAGI` version has the same names but is built for Gradio 3, so on Neo it will usually fail the browser check below and the Studio falls back.

**How the check works:**

1. **On the server, at start-up:** look through the *enabled* extensions (`modules.extensions.active()`; disabled ones don't count) for one that contains `agent_scheduler/` or `scripts/task_scheduler.py`, whatever its folder is called. Note its folder, git remote and commit, and which fork it is (bluelovers, cataclisma, original or unknown). Confirm that its package really loaded, so one that crashed at start-up isn't counted.
2. **In the browser, when the Studio tab opens:** check that the Enqueue button `#txt2img_enqueue` exists on the page and that `/agent-scheduler/v1/queue` answers. If both pass, Agent Scheduler is usable.
3. **Choose:**
   - **Auto** (default): Agent Scheduler if both checks pass, otherwise the Studio queue.
   - **Agent Scheduler** or **Studio queue**: fixed choices in Settings. If Agent Scheduler is chosen but not usable, the Studio says so and uses its own queue instead of failing.
4. **Show it:** a line in the Studio tab's queue card, for example:
   - "Queue: Agent Scheduler (bluelovers), 3 waiting"
   - "Queue: Studio queue (no queue extension found)"
   - "Queue: Studio queue (Agent Scheduler found, but its Enqueue button is missing; it may not support this Forge Neo version)"

   The check runs again when the tab is reopened, so installing or removing Agent Scheduler is picked up after the restart the WebUI needs anyway.

**What "Add to queue" does with Agent Scheduler:**

1. Remember what is in the txt2img prompt, negative and seed boxes now.
2. Put in the exact sample, its negative and its seed, and switch the Studio resolver off. Send the change events Gradio needs to register the new values.
3. Press `#txt2img_enqueue`. Agent Scheduler saves a task with **all** current txt2img settings, other extensions' settings included.
4. Put the user's prompt, negative and seed back (setting "Restore my prompt after queueing", on by default).
5. Read the queue count from `/agent-scheduler/v1/queue` to update the Studio's queue card.

The add API isn't used to add tasks, because it would need every setting passed by hand and would lose other extensions' settings. Pressing the real button is what a user would do, so it keeps everything.

**Bonus: "Queue template".** Because Agent Scheduler saves the Studio accordion's settings with each task, a **template** can be queued too. The resolver then runs when the task runs, with that task's seed, so each queued run gets fresh picks. The Studio's own queue stores exact samples only at first. Templates could come later.

**Effort:** about 1 day on top of the Studio queue (7.3).

### 7.7a Viewing the queue: brief and full

Agreed 2026-11-26: whether prompts are waiting in a list to be started or already queued, the user can see them **in brief** and **in full**. This applies to both queue systems.

**Brief (the list).** One row per item in the Studio tab's queue card:

| Column | Example |
|---|---|
| Position | 3 |
| Status | waiting, running, done, failed (Agent Scheduler also: paused) |
| Kind | exact sample, or template |
| Prompt, cut to one line | `A photo of red-haired woman in a misty forest, golden…` |
| Seed | 1834502771 |
| Folder | Main wildcards |

- A filter box searches the full text.
- Counts show at the top ("12 waiting, 1 running").
- The list updates by itself while a queue runs.
- Row actions: **Full**, **Copy**, **Remove**, **Move up / down**, **Back to Studio** (opens the item in the editor: exact samples as text, templates with their seed).

**Full (one item).** Opens the row in place, or in a side panel:

- the full prompt and negative prompt, with the original **template** next to them if there was one;
- seed, kind, wildcard folder and resolver options;
- for a template, a **preview of the prompt it will give** with its seed, made by the same engine, so you can see the result before it runs;
- the main txt2img settings saved with it (model, sampler, steps, size, CFG), where the queue system stores them;
- **Copy prompt**, **Copy all**.

**Show all in full:** one button turns every row into its full view, and one saves the whole list as a `.txt` file (one item after another, with blank lines between) for reading or keeping.

**Where the data comes from:**

- **Studio queue:** the server keeps every field itself, so brief and full are both complete.
- **Agent Scheduler:** `/agent-scheduler/v1/queue` returns each waiting task with its `params` (the saved settings, including the prompt), its status and a `name`. Both forks have this.
  - The Studio shows Agent Scheduler's tasks in the same list. It tags its own tasks by giving them a name ("Studio: …") through Agent Scheduler's task-update route, and keeps the template and seed for them in its own small record, so the full view can show them.
  - Tasks queued another way are shown too, marked "added outside the Studio", with whatever Agent Scheduler stores.
  - Remove and reorder use Agent Scheduler's own routes, so its own tab stays correct.
  - Which `params` field holds the prompt for tasks added with the Enqueue button must be checked in a real install.

**Effort:** about 1–2 days, counted within the queue stage.

### 7.8 Working well with other extensions

Agreed 2026-11-26: the extension should work well with the other wildcard, queue and prompt extensions people use. The general rule: **find other extensions by what is in them, not by folder name; work with them when found; never require them.**

- **An "Integrations" card** in the Studio tab lists what was found, which version or fork, and what the Studio does with each. A copy goes to the console at start-up. Users can see why something happens, and bug reports come with the facts.
- **All the detection lives in one place** in the code (`prompt_studio/integrations.py`), so supporting a new extension, or a new fork of one, is one small addition.

| Extension | Found by | What the Studio does |
|---|---|---|
| **Dynamic Prompts** (original or Neo fork) | its script and `sd_dynamic_prompts` package | Adds its folder to the folder list (7.4). Switches it off for generations where the Studio resolver is on (7.5). Infotext says which resolver ran. |
| **Wildcards** (basic) | `scripts/wildcards.py` with its settings | Adds its folder (or `--wildcards-dir`) to the folder list. The Studio runs first and leaves no `__` for it (7.5). |
| **Wildcard Composer Neo** | its script | Nothing needed: it only inserts `__tags__`. It reads the Dynamic Prompts folder, so the README suggests keeping that folder on the list. |
| **Agent Scheduler** (bluelovers or cataclisma fork) | `agent_scheduler` package, Enqueue button, queue API | Used for Add to queue and Queue template (7.7). |
| **Prompts from file or textbox** (built in) | always there | Left alone. The Studio queue is its own script, so the two don't touch. |
| **X/Y/Z plot** (built in) | always there | "Prompt S/R" changes the template before the resolver runs, so it can swap wildcard names or whole parts of a template. |
| **Hires. fix** (built in) | always there | Its own prompts are resolved with the same picks as the main prompt (`all_hr_prompts`). |

**Scope (Dave, 2026-11-26):** only the extensions in this table: the queue extensions, Dynamic Prompts and the basic Wildcards extension, plus the WebUI's own built-in tools. Other extensions, such as ADetailer or region-prompt extensions, are out of scope for now. The Studio leaves normal WebUI prompt syntax (`(word:1.2)`, `[a:b:0.5]`, `<lora:...>`, `BREAK`) untouched, but no special work or testing is planned for other extensions.

**Testing:** a short checklist in the extension (`docs/TESTING.md`) runs each row above in a real Forge Neo, both with the other extension installed and without it. It is repeated whenever Forge Neo or one of these extensions has a big update.

### 7.9 Not breaking what is built in

Agreed 2026-11-26: the extension must not break, or clash with, anything built into Forge Neo, or into the other WebUIs in scope (A1111, Forge by lllyasviel, reForge; SD.Next is out of scope). Checked against Forge Neo's source; the others share the same base.

**Ground rules:**

1. **Off means untouched.** With the Studio accordion off, and for any generation sent through the API without Studio settings, the extension changes nothing: no prompt, no seed, no infotext.
2. **No Studio syntax means untouched.** Even with the accordion on, a prompt that has no `__name__`, `${...}` or (with inline choices on) `{...}` is passed on **byte for byte**. The "one paragraph" and "tidy" options only apply to prompts the Studio actually resolved.
3. **Unknown names are left as written.** `__name__` that isn't a file in the active folder stays as it is in the WebUI. The Studio's "[Missing: …]" markers are only shown when "Mark missing wildcards" is switched on for checking. This protects LoRA, embedding and file names that happen to contain double underscores.
4. **Run at the normal time only.** The Studio only changes prompts in `process()`, the same step Dynamic Prompts and Wildcards use. It doesn't replace or patch any WebUI function.
5. **Keep to its own names:**
   - web routes under `/prompt-studio/`;
   - Settings options and element ids that start with `prompt_studio_`;
   - its JavaScript wrapped so it adds only one global name;
   - its CSS limited to its own elements, with no root `style.css` that styles the WebUI;
   - browser storage keys with their own prefix.
6. **Use only what both Gradio versions have.** Gradio 3.41 (A1111, reForge) and 4.40 (Forge Neo, Forge) share Checkbox, Dropdown, Textbox, Button, HTML and the WebUI's own `InputAccordion`. Nothing else is used, and there are no pip installs.
7. **Python 3.10 to 3.13.** A1111 runs on 3.10 and Forge Neo on 3.13, so no newer-only language features.

**Built-in features, one by one:**

| Built-in feature | Clash? | What the extension does |
|---|---|---|
| **Prompt syntax**: `(word:1.2)`, `[a:b:0.5]`, `[a\|b]` alternation, `AND`, `BREAK`, `<lora:…>`, Forge Neo's LoRA Control `<lora:name:[w1@t1, …]>` | No, outside `{…}` | Left untouched. One edge case: **inside** a `{…}` choice, the Studio splits options at every `\|`, so `{[cat\|dog]\|bird}` would break the alternation. Fix in **both** engines (a small app change too): ignore `\|` inside `[…]`, `(…)` and `<…>` when splitting choices. |
| **Styles** (incl. `{prompt}` placeholder) | No | Styles are applied in `setup_prompts`, before `process()`, so `{prompt}` is already replaced. Wildcards inside a style's text get resolved too, which is a bonus. |
| **Prompt matrix** (built-in script) | **Yes, with inline choices** | It splits the whole prompt at every `\|` before anything else, which would break `{a\|b}` choices. The accordion warns when Prompt matrix is the chosen script and the template has `{…}` with `\|`. `__file__` and `${…}` are fine with it. |
| **Prompts from file or textbox** | No | Each line goes through `process()` like a normal prompt, so Studio templates in its lines work. Left alone. |
| **X/Y/Z plot** | No | Its Prompt S/R changes the text before the resolver runs. A Seed axis gives different picks per seed, as expected. |
| **Hires. fix and Refiner** | No | Hires. prompts get the same picks as the main prompt. An empty Hires. prompt keeps the WebUI's normal "use the main prompt" behaviour. |
| **Batch count, batch size, seed `-1`, variation seed** | No | Picks follow each image's final seed (`p.all_seeds[i]`), so they repeat with the same seed. Variation seed doesn't change the picks. |
| **Infotext / PNG Info / Send to and the ↙ paste button** | Could, if done badly | The infotext keeps the WebUI's normal `Prompt` (the resolved text), so pasting gives the same image as before with nothing to resolve. The Studio's extra fields ("Studio template", folder, options) are stored but **not** pasted back into the accordion by default, so a paste never switches the resolver on by surprise. A "Restore template" button in the accordion brings the template back when wanted. |
| **Token counter** | No | Shows the count for the template text as typed, the WebUI default. Later, optionally, Forge Neo's `on_before_token_counter` hook could count a sample resolved with a fixed seed instead (setting, off by default). |
| **Prompt-bracket checker** (built-in extension) | No | It checks `()`, `[]` and `{}` balance. Studio templates are balanced, so it only warns on real mistakes. |
| **Ctrl+Enter, Esc** (WebUI generate / interrupt keys) | No | Inside the Studio tab's iframe, keys stay in the iframe, so the Studio's own Ctrl+Enter (new sample) doesn't start a generation. The accordion adds no shortcuts. |
| **Generate forever, Interrupt, Skip** | No | Work as usual, Studio queue included (it runs as a normal script). |
| **API** (`/sdapi/v1/txt2img`) | No | If an API call doesn't mention the Studio, the Studio stays off (rule 1). API users can switch it on through `alwayson_scripts`. |
| **`--gradio-auth`, `--api-auth`** | Must respect | The Studio's routes check the same login (section 3a), so they don't open a gap. |
| **Generation lock (one job at a time)** | No | The Studio queue runs inside the normal Generate call, so it takes its turn like any other job. |

**Testing:** `docs/TESTING.md` gets a "built-ins" part. Each row above is run in Forge Neo with the Studio on and off, and the results are compared with a run without the extension installed. The rows marked "Could" or "Yes" are also run on A1111 or reForge (Gradio 3.41).

### 7.10 Updated stages

1. **Stage 1, about 1 week:** the resolver accordion (section 5, stage 1), plus the **folder list** (7.4), the **Dynamic Prompts handling** (7.5) and the **integrations module** (7.8) for the wildcard extensions. The **ground rules for built-ins** (7.9) apply from the first line of code, and the built-ins test list is run before each stage is released.
2. **Stage 2, about 1 week:** the Prompt Studio tab with the folder list as a source, **Send template / Send exact sample** (7.2) and the **Integrations card**.
3. **Stage 3, about 1–1½ weeks:** the **Studio queue** (7.3), **queue detection and Agent Scheduler** (7.7), and the **queue list in brief and in full** (7.7a).
4. **Stage 4, as wanted:** saving inside the WebUI, real token counts, history linked to images, a shared state file, full testing on Forge, reForge and A1111 (SD.Next later, if ever).
5. **Small change to the standalone app** (any time before stage 1's parity tests): ignore `|` inside `[…]`, `(…)` and `<…>` when splitting `{…}` choices (7.9), so both engines treat WebUI alternation the same way.
