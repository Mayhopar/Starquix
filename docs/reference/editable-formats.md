# Editable Astro formats

Generated from executable editor fixtures. Never make one file per variant. Keep one component source and typed props with defaults.

After writing Astro files, run `starquix check <changed .astro files>`. Fix reported unsupported authored markup in the same turn. The checker reports unsupported fields; it does not undo external writes. Partial class edits need the observed rendered baseline and must preserve every dynamic token.

### class-missing

```astro
---
const variant = 'flex gap-4';
const size = 'lg';
const types = { primary: 'flex gap-4' };
const type = 'primary';
---
<div />
```

Editable field: classes. Example requested value: "px-12".

### class-literal

```astro
---
const variant = 'flex gap-4';
const size = 'lg';
const types = { primary: 'flex gap-4' };
const type = 'primary';
---
<div class="px-4">x</div>

```

Editable field: classes. Example requested value: "px-12 flex".

### class-braced

```astro
---
const variant = 'flex gap-4';
const size = 'lg';
const types = { primary: 'flex gap-4' };
const type = 'primary';
---
<div class={'px-4'} />
```

Editable field: classes. Example requested value: "px-12".

### class-list-literal

```astro
---
const variant = 'flex gap-4';
const size = 'lg';
const types = { primary: 'flex gap-4' };
const type = 'primary';
---
<div class:list={['px-4']}>x</div>

```

Editable field: classes. Example requested value: "px-12 flex".

### class-leading-concat

```astro
---
const variant = 'flex gap-4';
const size = 'lg';
const types = { primary: 'flex gap-4' };
const type = 'primary';
---
<div class={'px-4 py-3 ' + variant}>x</div>

```

Editable field: classes. Example requested value: "px-12 py-3 flex gap-4".

### class-fused-prefix

```astro
---
const variant = 'flex gap-4';
const size = 'lg';
const types = { primary: 'flex gap-4' };
const type = 'primary';
---
<div class={'text-' + size}>x</div>

```

Editable field: classes. Example requested value: "text-lg font-bold".

### class-leading-list

```astro
---
const variant = 'flex gap-4';
const size = 'lg';
const types = { primary: 'flex gap-4' };
const type = 'primary';
---
<div class:list={['px-4 py-2', variant]}>x</div>

```

Editable field: classes. Example requested value: "px-12 py-2 flex gap-4".

### class-plus-list

```astro
---
const variant = 'flex gap-4';
const size = 'lg';
const types = { primary: 'flex gap-4' };
const type = 'primary';
---
<div class="px-4" class:list={[variant]}>x</div>

```

Editable field: classes. Example requested value: "px-12 flex gap-4".

### class-instance-fallback

```astro
---
const variant = 'flex gap-4';
const size = 'lg';
const types = { primary: 'flex gap-4' };
const type = 'primary';
---
<div class:list={Astro.props.buttonClass ?? ['px-4', types[type]]} />
```

Editable field: classes. Example requested value: "px-12 flex gap-4".

### variable-control

```astro
<p class="text-[var(--ink)]">Text</p>
```

Editable field: variable:--ink. Example requested value: "text-[var(--accent)]".

### text-literal

```astro
<p>Hello</p>
```

Editable field: text. Example requested value: "Welcome".

### text-inline

```astro
<p>Hello <strong>there</strong></p>
```

Editable field: text. Example requested value: "Hello <strong>friend</strong>".

### text-instance-fallback

```astro
<p>{Astro.props.label ?? "Button"}</p>
```

Editable field: text. Example requested value: "Next".

### media-literal-src

```astro
<img src="/a.png" alt="A" />
```

Editable field: src. Example requested value: "/b.png".

### media-literal-alt

```astro
<img src="/a.png" alt="A" />
```

Editable field: alt. Example requested value: "Portrait".

### media-instance-fallback

```astro
<img src={Astro.props.src ?? "/a.png"} />
```

Editable field: src. Example requested value: "/b.png".

### link-literal

```astro
<a href="/about">About</a>
```

Editable field: href. Example requested value: "/team".

### component-prop

```astro
---
import Button from './Button.astro';
---
<Button count={2} wide={false} />
```

Editable field: prop:count. Example requested value: "3".

### conditional-icon

```astro
{true && <svg class="w-4" />}
```

Editable field: classes. Example requested value: "w-6".

### class-refusal-0

```astro
---
const user = {};
const props = {};
const calculate = () => 'p-4';
const variant = 'flex gap-4';
const size = 'lg';
const types = { primary: 'flex gap-4' };
const type = 'primary';
---
<div class={calculate(user)} />
```

Unsupported classes: dynamic-expression. Edit this field in source.

### class-refusal-1

```astro
---
const user = {};
const props = {};
const calculate = () => 'p-4';
const variant = 'flex gap-4';
const size = 'lg';
const types = { primary: 'flex gap-4' };
const type = 'primary';
---
<div class={`p-${size}`} />
```

Unsupported classes: dynamic-expression. Edit this field in source.

### class-refusal-2

```astro
---
const user = {};
const props = {};
const calculate = () => 'p-4';
const variant = 'flex gap-4';
const size = 'lg';
const types = { primary: 'flex gap-4' };
const type = 'primary';
---
<div class:list={[variant]} />
```

Unsupported classes: dynamic-expression. Edit this field in source.

### class-refusal-3

```astro
---
const user = {};
const props = {};
const calculate = () => 'p-4';
const variant = 'flex gap-4';
const size = 'lg';
const types = { primary: 'flex gap-4' };
const type = 'primary';
---
<div {...props} class="p-4" />
```

Unsupported classes: ambiguous-source. Edit this field in source.

### media-dynamic-src

```astro
---
const user = {};
const lookup = (u) => '/a.png';
---
<img src={lookup(user)} alt="A" />
```

Unsupported src: dynamic-expression. Edit this field in source.

### media-dynamic-alt

```astro
---
const altText = 'A';
---
<img src='/a.png' alt={altText} />
```

Unsupported alt: dynamic-expression. Edit this field in source.

### link-dynamic

```astro
---
const route = '/about';
---
<a href={route}>About</a>
```

Unsupported href: dynamic-expression. Edit this field in source.

### text-dynamic

```astro
---
const label = 'Hello';
---
<p>{label}</p>
```

Unsupported text: dynamic-expression. Edit this field in source.
