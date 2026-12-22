# Visual configuration

Edit these JSON files to customize the appearance without changing the catalog:

- `theme.json` controls colors, backgrounds, borders, shadows, button and state
  styling, and typography. Values are applied as CSS custom properties. Keep
  color values in CSS format (for example `#f2c76b` or `rgba(0, 0, 0, 0.2)`).
  Background entries may also use valid CSS gradients.
- Start with `colors.page`, `colors.panel`, `colors.text`, `colors.gold`, and
  `colors.goldBright` for the overall palette. Backgrounds, borders, shadows,
  buttons, states, and typography can be adjusted independently.
- `assets.json` contains paths relative to the site root (`site/`). Keep the existing
  directory structure when replacing an image. Use `null` when an optional
  background or decoration is not being used.

The application checks configured image files before applying them. Missing or
invalid images are skipped, leaving the underlying CSS colors and layout in
place. CSS defaults provide the existing appearance if a theme setting cannot
be loaded. JSON does not support comments; use this guide when deciding what a
setting controls.

Theme values are CSS values stored as strings. For example, edit
`typography.bodyFamily` to change the general font, or `shadows.panel` to
change the panel shadow. Keep the setting names unchanged.

## Theme settings

- `colors`: `page` and `panel*` are the dark surfaces; `gold` and `goldBright`
  are the accents; `text`, `muted`, and `soft` are the dark-theme text levels.
  `light*` values style the light Training List and selection overlay.
  `search*`, `roster*`, `card*`, `featuredPlaceholder`, `artCaption`, `slot*`,
  `modal*`, `outfit*`, `detailMuted`, `scrollbar*`, `disabledText`, and
  `linkDecoration` control their correspondingly named UI elements.
- `backgrounds`: each key is a surface or state background. `page` is the
  outer page; `trainingPanel` and `archiveOverlay` are textured panels;
  `trainingHeader`, `trainingSlot`, `trainingRecordPanel`, `roster*`,
  `outfitOption`, `characterDetail`, `video*`, and `credit*` style those
  specific regions. `brandMark`, `lightInput`, `artCaption`, and `modalBackdrop`
  control the logo tile, search input, artwork fade, and modal dimmer.
- `borders`: each key controls the border for the named component, including
  `trainingPanel`, `slot`, `roster*`, `outfit`, `search`, `videoFrame`,
  `disabledButton`, `creditGroup`, and `modal`.
- `shadows`: each key controls the named component's depth or glow, including
  the brand mark, panels, controls, cards, roulette highlight, and modal.
- `buttons`: `primary*` styles the Surprise Me button; `disabled*` styles the
  unavailable action buttons.
- `states`: `hover*`, `selected*`, `rouletteBorder`, `focusOutline`, and
  `linkHover` control interaction feedback.
- `typography`: `bodyFamily` and `displayFamily` set font families; `baseSize`,
  `smallSize`, and the three heading sizes control text scale; `strongWeight`
  sets the shared bold weight. The default family is bundled locally with
  Extra Light, Regular, and Extra Bold faces; no external font download is needed.

## Asset groups

- `backgrounds.pageTexture` and `panelTexture`: optional page and panel art.
- `characters.placeholder`: fallback art shown when catalog artwork is absent.
- `frames.rosterCard*` and `characterSlot*`: default and selected frames;
  `characterNameplate`: selected-trainee nameplate.
- `buttons.selectTrainee`: sprite behind the trainee selection label.
- `icons.search` and `closeModal`: search and close symbols.
- `selection.trainingTitle`: Training List title sprite.
- `decorative.pageAccent`: optional page decoration.
