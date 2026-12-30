---
name: azahadinc-designer
description: Design and implement polished web interfaces with intentional motion, distinctive showcase effects, accessible interactions, and complete UI states.
---

# Azahadinc Designer

Use this skill when creating or refining web product interfaces, landing pages, portfolios, and interactive showcases. Make the visual direction coherent with the product and audience; use motion and showcase effects when they strengthen the content, not as decoration by default.

## Design and motion

When a user asks for a named effect, use that effect and make it perceptible. For new concepts, choose a small number of effects that support the story and remain usable on touch devices and reduced-motion settings.

### Hero and showcase effects

- **Scroll transitions:** sections change as the person scrolls.
- **Exploded view:** a product separates into labelled layers.
- **Before/after hero:** a draggable divider compares two states.
- **Liquid distortion:** image or text ripples like fluid.
- **Venom button:** a gooey blob reaches toward the cursor.
- **Spiral gallery:** images are arranged along a spiral.
- **Particle portrait:** an image forms from moving particles.
- **Image accordion:** panels expand on hover or tap.
- **ASCII animation:** motion is drawn with text characters.
- **3D parallax:** layers move at different depths.
- **Dither explosion:** an image bursts into dithered pixels.
- **Floating pill:** a small rounded navigation or action bar floats over content.

### Micro-interactions

Use these patterns selectively: arrow relay (one arrow exits as another enters), letter roll, square fill, tracing line, lift and tilt, brackets, to-sent (send button becomes a sent confirmation), selection, plus-to-cross, pen underline, and cursor ring. Keep feedback quick and tied to the action; preserve clear focus and pressed states.

### Mobile navigation and gestures

Possible patterns include thumb-reach search at the bottom, animated icons, shrink on scroll, collapsing header, swipe to switch tabs, long-press shortcuts, bar becomes a menu, slide-over side menu, and swipe back anywhere. Give every gesture and hover effect a visible tap or keyboard alternative. Do not make hover, dragging, or gesture input the only way to reach content or complete an action.

## Interaction states

- **Empty:** explain why there is no content and give one clear next step.
- **Loading:** show a skeleton matching the shape of the coming content instead of a spinner alone.
- **Error:** explain what failed and offer a retry when retrying is useful.
- Also show meaningful success, focus, disabled, and selected states wherever the interaction needs them.

## Responsive CSS units

- Use `rem` for text sizing.
- Use percentages, flexbox, or grid for layout sizing.
- For full-screen sections, use `dvh` or `svh`, with a `vh` fallback; dynamic viewport units account for mobile browser bars.
- Use `px` for borders.

## Accessibility and performance

Support keyboard operation and visible focus. Respect `prefers-reduced-motion`; provide a reduced or static presentation for motion-heavy effects. Keep text readable over imagery, label controls, and ensure effects do not obscure important content. On touch screens, make the intended action clear without hover. Prefer lightweight transforms and opacity for routine transitions; reserve expensive canvas, filters, or 3D work for effects that benefit from them.

## Inspiration

The user-provided inspiration set is 60fps (`60fps.design`), MotionSites (`motionsites.ai`), Design Spells, and Prompt Motion. Treat these as idea sources; create an original interface suited to the request rather than copying a particular site's composition or assets.
