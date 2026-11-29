// Exercise the homepage comparison with deterministic input and scroll timing.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'kfx-home.js'), 'utf8');

function comparison({ animated = true, focused = false } = {}) {
  let split;
  let onEnter;
  let tween;
  function element(fields = {}) {
    const listeners = {};
    return {
      ...fields,
      addEventListener(name, listener) { listeners[name] = listener; },
      emit(name, event) { listeners[name]?.(event); },
    };
  }
  const range = element({ value: '50' });
  const frame = element({
    style: { setProperty(_key, value) { split = value; } },
    getBoundingClientRect() { return { left: 0, width: 100 }; },
    setAttribute() {},
    setPointerCapture() {},
  });
  const compare = {
    querySelector(selector) { return selector === '.kfx-compare__frame' ? frame : range; },
    querySelectorAll() { return []; },
  };
  const document = {
    activeElement: focused ? range : null,
    getElementById(id) { return id === 'kfx-compare' ? compare : null; },
    querySelectorAll() { return []; },
  };
  const ScrollTrigger = { create(options) { onEnter = options.onEnter; } };
  const gsap = {
    fromTo() {},
    to(target, options) {
      let killed = false;
      tween = {
        kill() { killed = true; },
        finish() {
          if (killed) return;
          target.v = options.v;
          options.onUpdate();
          options.onComplete();
        },
      };
      return tween;
    },
  };
  const window = { gsap, ScrollTrigger, console };
  vm.runInNewContext(source, { window, document, gsap, ScrollTrigger, console });
  window.KFX[animated ? 'homeInit' : 'homeStatic']();
  return {
    range,
    frame,
    enter() { onEnter?.(); },
    finish() { tween?.finish(); },
    select(value) { range.value = String(value); range.emit('input'); },
    assertSplit(value) {
      assert.equal(range.value, String(value), 'range value');
      assert.equal(split, value.toFixed(2) + '%', 'visible split');
    },
  };
}

{
  const widget = comparison();
  widget.select(81);
  widget.enter();
  widget.finish();
  widget.assertSplit(81);
}
{
  const widget = comparison();
  widget.enter();
  widget.range.emit('focus');
  widget.finish();
  widget.assertSplit(7);
}
{
  const widget = comparison({ focused: true });
  widget.enter();
  widget.finish();
  widget.assertSplit(50);
}
{
  const widget = comparison();
  const touch = { target: widget.frame, pointerType: 'touch', pointerId: 1, clientX: 30, clientY: 30 };
  widget.frame.emit('pointerdown', touch);
  widget.frame.emit('pointermove', { ...touch, clientX: 77 });
  widget.enter();
  widget.finish();
  widget.assertSplit(77);
}
{
  const widget = comparison();
  const touch = { target: widget.frame, pointerType: 'touch', pointerId: 1, clientX: 30, clientY: 30 };
  widget.frame.emit('pointerdown', touch);
  widget.frame.emit('pointermove', { ...touch, clientY: 70 });
  widget.enter();
  widget.finish();
  widget.assertSplit(58);
}
{
  const widget = comparison({ animated: false });
  widget.assertSplit(50);
  widget.select(24);
  widget.assertSplit(24);
}

console.log('Homepage comparison: six keyboard, touch and reduced-motion scenarios passed');
