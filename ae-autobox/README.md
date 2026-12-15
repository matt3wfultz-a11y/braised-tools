# AutoBox for After Effects

Select some layers, click **Create Box**, and AutoBox puts a rounded box behind
them. Each layer gets an **In Box** switch: keyframe it to say when the layer
counts, and the box morphs to fit the layers that are in, on their own keyframe
curves. Only the switches change it: **Auto Keys** sets them from your
animation (fades included) when you make the box or click it, and after that
hiding, fading or parenting a layer leaves the box alone. That means the box can
be their track matte.

- **You decide what's in.** The box's layers are listed in its Effect Controls,
  and each one's In Box switch (a checkbox you can keyframe) says when it counts.
  Visibility, opacity and parenting never change the box.
- **Auto Keys** does the keyframing for you: it reads your animation (slides,
  fades, pops, typewriters, out points) and keys each switch where the layer
  comes in and goes. The keys are plain keyframes you can move or delete.
- **It fits layers where they come to rest.** Animate a layer inside the box and
  the box doesn't jitter along; it goes to where each move ends, on that move's
  easing.
- **No expressions on your layers.** Position, Scale, everything stays native
  and keyframeable. Only the box itself carries expressions.
- **Native look**: fill, stroke, gradients and corner roundness are the box's own
  shape properties, edited in its Contents. Gradients stretch with the box.
- **Matte** sets the box as its layers' track matte in one click.

Works in After Effects 2020 (17.0.1) and newer, on macOS and Windows, with
either the JavaScript or the Legacy ExtendScript expression engine. **Matte**
needs After Effects 2023 (23.0) or newer.

## Install

### ZXP (recommended)

1. Download [`dist/AutoBox.zxp`](dist/AutoBox.zxp).
2. Open it with [ZXP Installer](https://aescripts.com/learn/zxp-installer/) (or Anastasiy's Extension Manager).
3. Restart After Effects and open **Window › Extensions › AutoBox**
   (named **Extensions (Legacy)** in some newer versions).

The ZXP is signed with a self-signed Braised Animation certificate.

### Script panel (no installer)

Copy [`AutoBox.jsx`](AutoBox.jsx) into After Effects' `Scripts/ScriptUI Panels`
folder and restart. It appears as **Window › AutoBox.jsx**. Both versions run
the same code and make the same boxes.

## Use

1. Select the layers you want boxed: text, shapes, footage, precomps or another box.
2. In the panel, set padding, corner radius, fill and stroke.
3. Click **Create Box**.

AutoBox adds a shape layer named `AutoBox 1` directly below the lowest selected
layer. Your layers keep their position, parenting and keyframes; each gets an
**In Box** effect (see below).

### What's in a box

The box's layers are listed at the bottom of its Effect Controls as **Layer 1**,
**Layer 2**… Each points at one layer, and keeps pointing at it when you rename
it, edit its text or reorder the timeline. Use **Add to Box** and **Remove** to
change the list (or point a Layer control at a different layer yourself).

Parenting is yours: parent the layers to a controller null, to each other, to the
box (so moving the box moves them), or to nothing. If all the layers you box
share one parent, the new box is parented to it too, so it turns and scales with
them.

### The In Box switch

Every layer in a box gets an **In Box** checkbox in its own Effect Controls. A
layer counts while its switch is on and it's between its in and out points.
That's all: hiding it (the eyeball), lowering its opacity, parenting it or
moving it never takes it out of the box.

Keyframe the switch like any checkbox, or use the panel: select layers and click
**Key On** or **Key Off** to key their switches at the playhead. The first key
also holds what the switch was until then, so keying a layer off at 3s leaves it
on before 3s. In the panel's **Layers** list, clicking a switch works like the
checkbox itself: with no keyframes it changes the switch for the whole layer
(the box refits at once), with keyframes it adds a key at the playhead.

**Auto Keys** keys the switches for you from the animation. A layer that slides,
fades, scales or types on is switched on as it comes in; one that slides, fades
or scales away, is erased, or reaches its out point is switched off. A layer
that's in for its whole time gets no keys. Create Box and Add to Box run it for
layers whose switch has no keys yet; **click Auto Keys again whenever you change
the animation** (it asks before replacing keys). If you make the box first and
animate afterwards, the Layers list marks the layers that animate without keys
(!) until you do: until then the box follows every move. Auto Keys tells
entrances from exits partly by where the layers were when you made the box, so
make the box with the layers in place if you can. A box made at 0:00, before the
layers come in, is read right for layers that come in within a second; for a
layer that waits longer before it comes in, check its keys.

### How the box animates

The box doesn't follow its layers frame by frame:

- **It fits each layer where it comes to rest.** While a layer is in, each of its
  moves (Position, Scale, Rotation, Anchor Point, Source Text changes, and those
  of the layers it's parented to) takes the box to where that move ends, on the
  move's own curve, ease, overshoot and bounce included. Lots of little keyframed
  moves (more than eight, like a hand-keyed wiggle) make it hold one shape that
  covers them all.
- **When a switch turns on**, the box morphs to fit: on the curve of a move that's
  under way or starts within **Morph Time**, measured where that move ends;
  otherwise over Morph Time with **Morph Ease**, ready by the time the switch
  turns on.
- **When a switch turns off**, the box keeps that layer's space until another
  layer switches on, then morphs to fit the layers that are in. So a matte doesn't
  cut a layer on its way out. If a layer goes while another is still coming in,
  that morph refits without it. **When Empty: Collapse** shrinks the box away when
  the last layer goes.
- **Grow From** sets how the box first appears: **Motion** grows it from the side
  the first layer comes from (or that layer's anchor for a scale-in, or the start
  of the line for a typewriter; a fade finds the box already there), **Box
  Anchor** grows it from that point, **Snap** shows it whole.
- A layer that has landed is never cut while a slower one is still on its way.
- A layer moved by **expressions** (a wiggle, a counter, a rig), by **dense
  keyframes** such as tracking data, or a **box inside a box** is followed frame by
  frame.

**Freeze** (on the box's Effect Controls) holds the box while it's on, then eases
back over Morph Time. On with no keyframes, it locks the box at its shape on its
last frame (or, if the box has collapsed by then, its last shape with layers in
it). **Follow Every Frame** makes the box wrap the layers that are in, where
they are, on every frame, instead of where they come to rest.

### Using the box as a track matte

Select a box (or one of its layers) and click **Matte**. Every layer on its list
uses it as its Alpha track matte, so they only show inside the box, and the box
stays visible as their background (made longer if it has to be, to last as long
as they do). Click again to take the mattes off, from layers that have since
left the box too. With several boxes selected, one click turns them all on, or
all off. Remove takes a box off as the matte of the layers it takes out of it. This needs After Effects 2023 or newer, where any
layer can be a track matte.

The matte is the box as it renders: if the box is see-through (Opacity or Fill
Opacity below 100%, a gradient with see-through color stops) or has effects such
as a drop shadow, its layers fade or show along with it. Matte points this out.
For a see-through or shadowed box, duplicate it, keep the copy fully opaque with
no effects, and use the copy as the matte.

### The box's look

Open the box layer's **Contents › AutoBox**:

| Item | |
| --- | --- |
| Box Rect | Size and Position are AutoBox's. **Roundness** is the corner radius (After Effects caps it at half the shorter side). |
| Stroke, Gradient Stroke | Native strokes, above the fills. |
| Fill, Gradient Fill | Native fills. |

The panel switches on the ones you pick and turns the others off with their
eyeball, so you can also switch between them by hand. Colors, widths, opacity,
line joins and dashes are all yours to change and animate. The panel never
changes anything you've keyframed.

**Gradients stretch with the box.** Their Start Point and End Point are
percentages of the box: 0,0 is the center, −50,0 the left edge, 50,−50 the
top-right corner. Scripts can't set gradient colors, so a new gradient is After
Effects' default white to black. Click **Edit Gradient** to set it (with as many
stops as you like).

### Effect Controls

| Control | What it does |
| --- | --- |
| Padding | Space between the layers and the edge of the box. |
| Extra Top / Right / Bottom / Left | Added to Padding on that side. |
| Min Width / Min Height | The smallest the box may get. 0 means it fits the layers. |
| Box Anchor | Where the box grows from (Grow From: Box Anchor) and shrinks to (Collapse), and the side Min Width/Height grow away from. |
| Follow Every Frame | Off: the box fits layers where they come to rest. On: it wraps the layers that are in on every frame. Read at the box's first frame. |
| Grow From | Motion, Box Anchor or Snap: how the box first appears. |
| When Empty | Hold or Collapse: what the box does when its last layer goes. |
| Morph Time | How long the box takes to change when a switch turns on with no move to follow (seconds). Also used after Freeze. |
| Morph Ease | Linear, Ease In, Ease Out or Ease In Out, for those morphs. |
| Freeze | While on, the box holds its shape. |
| Layer 1, Layer 2… | The box's layers. |

### The panel

The panel is laid out like After Effects' own Effect Controls:

- **Blue values** work like After Effects' hot text. Drag left or right to change
  them (**Shift** for bigger steps, **Ctrl/Cmd** for finer ones), or click to type
  (Enter to apply, Esc to cancel, Tab to move to the next value). Arrow keys
  nudge a focused value.
- Click the **triangle** next to a value to open its slider.
- Each section has a **Reset** link that restores its defaults.

Its values are the **defaults for new boxes**. **Apply to Box** pushes them onto
the selected box or boxes, leaving anything you've keyframed alone.

The **Layers** section lists the layers of the selected box (or of the box a
selected layer is in), each with its In Box switch at the current time (a ◆
means the switch has keyframes, a dimmed name that the playhead is outside the
layer's in and out points, a ! that it animates without In Box keys). Click a
switch to flip it, or a name to select that layer. **Key On**, **Key Off** and
**Auto Keys** work on the selected layers (Auto Keys on a selected box works on
all its layers). A selected layer that has an In Box switch but is on no list (a
duplicate, or the second half of a split layer) is named there: select it with
the box and click Add to Box.

Other buttons:

- **Add to Box**: select a box and some other layers to add those layers to it.
- **Remove**: takes the selected layers off every box that lists them (or, with
  a box selected too, off that box only). They stay where they are, parented as
  they were. Deleting a layer leaves its Layer control at None; the next change
  to the box removes it.
- **Select Layers**: selects every layer in the selected box.
- **Matte**: see above.
- **Release**: bakes the box's size into plain keyframes and removes AutoBox's
  expressions, controls, list and In Box switches. The look stays.

### Boxes made with older versions

Old boxes keep working as they are. To bring one up to date, select it and click
**Apply to Box** (or **Add to Box**). AutoBox asks first, then:

- **AutoBox 3.0 boxes**: the layers parented to it go on its list (not nulls, or
  layers whose In Box menu was set to Skip), and their parenting stays. Its In Box
  menus become switches with the same keyframes (In on, Out and Skip off), and
  layers that 3.0 read by itself (Auto) are keyed by Auto Keys, so the box moves as
  it did. Smart Animate off becomes Follow Every Frame on.
- **AutoBox 1 and 2 boxes**: their layers lose their old AutoBox expressions and
  stay where they are (a stack becomes plain layers you can arrange with the Align
  panel), and go on the box's list. Its fill and stroke become native shape
  properties with the same colors, widths and corner radius; its Tint effect and
  separate stroke layer go. Scripts can't set gradient colors, so a gradient goes
  back to white and black: set it again with Edit Gradient. Keyframes on its old
  look controls carry over, hold keys and easing included (a keyframed gradient
  angle doesn't: AutoBox says so). Boxes from AutoBox 1.0 can also track layers
  that are parented to something else; AutoBox asks whether to parent those to
  the box.

The first click only converts. Click **Apply to Box** again to apply the panel's
settings.

### Good to know

- **Nested boxes.** A box can be on another box's list. The outer box follows the
  inner box frame by frame, as it morphs.
- **A layer in two boxes** has one In Box switch for both.
- **Locked layers** are left alone: Apply, Remove, Release and Matte skip them
  and say so. Converting or releasing an old box unlocks its layers for the
  moment and locks them again.
- **Cameras, lights, nulls, adjustment and audio layers** can't be boxed.
- **Layers are measured by their unrotated bounds** in the box's space. Rotate
  the box itself rather than the layers inside it.
- **The box is 2D.** 3D layers are measured as if they were flat (Z rotation
  only: X/Y rotation, orientation and cameras are ignored).
- **Precomps and footage are measured by their full frame.** Crop a precomp to
  its content (Composition › Crop Comp to Region of Interest), or box the layers
  inside it.
- **Text height can jitter.** The box measures the actual letters, so a line with
  descenders (g, y, p) is a little taller than one without. Set **Min Height** to
  steady it.
- **The box has no motion blur of its own**, because its expressions would run
  for every motion blur sample. It morphs on its layers' curves anyway.
- **Many layers or long animations** make the box's expressions work harder. If
  playback slows down, turn on Freeze for stretches where nothing changes, or
  Release a finished box.

## Development

```sh
npm install
npm test           # Node tests: AE scripting/expression mock + CEP panel in jsdom
npm run build:zxp  # stage, sign and verify dist/AutoBox.zxp
```

The box's expression engine is written in readable ES3 in `src/engine.js`, and
Auto Keys' analysis in `src/analysis.js`. `node scripts/build-engine.js` writes
both into `AutoBox.jsx` (the tests check it's up to date).

After Effects can't run in CI, so `test/ae-mock.js` stands in for it. It mocks
just enough of AE's scripting objects, the expression runtime and ScriptUI to run
the real `AutoBox.jsx`. It models AE's quirks that matter here: text layers that
rename themselves as their text changes, property references that go stale,
shape items that can't safely be reordered, gradient colors scripts can't touch,
`sourceRectAtTime` reading its time as layer time, X/Y Position that can't be
read unless separated, hold-only checkboxes, Layer controls that follow their
layer, locked layers, eased keyframes, track mattes and expression cycles. The
tests check box sizes and curves down to the pixel, and parse every expression
AutoBox writes as plain ES3 for the Legacy ExtendScript engine.
`test/fixtures` holds AutoBox 1.0, 2.0.1 and 3.0.0, which the tests use to make
old boxes and convert them. The CEP panel is tested in jsdom, with its
evalScript calls routed into that same mock.

To build the ZXP you need Adobe's `ZXPSignCmd`. Either set `ZXPSIGNCMD` to its
path, or run `npm install --no-save zxp-provider` to get Adobe's macOS and Windows
builds. On Linux, the Windows build runs under Wine (set `WINE` if it isn't on
your `PATH`). On the first build, the script creates a self-signed certificate at
`cert/autobox.p12` (git-ignored). To sign with your own certificate, set
`ZXP_CERT` and `ZXP_CERT_PASSWORD`.

```
AutoBox.jsx          the host actions + ScriptUI panel, with the engine built in
src/                 the expression engine (engine.js) and Auto Keys (analysis.js)
cep/                 CEP panel: CSXS/manifest.xml, index.html, css/, js/
scripts/             build-engine.js (src → AutoBox.jsx), build-zxp.js (stage, sign, verify)
dist/AutoBox.zxp     the signed extension
test/                mock After Effects + tests
```
