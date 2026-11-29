<template>
  <uni-popup ref="popup" :type="confirmLabel ? 'center' : 'bottom'" :safe-area="false"
    :is-mask-click="!busy" mask-background-color="rgba(24, 24, 27, 0.38)" @change="onChange">
    <section ref="panel" class="panel" :class="{ confirmation: confirmLabel }"
      role="dialog" aria-modal="true" :aria-label="title" :aria-busy="busy" tabindex="-1"
      @click.stop @touchstart.stop
      @keydown.tab="keepFocus" @keydown.esc.stop.prevent="dismiss" @keyup.esc.stop>
      <div v-if="!confirmLabel" class="grabber" aria-hidden="true" />
      <header class="heading">
        <h2>{{ title }}</h2>
        <component v-if="!confirmLabel" :is="'button'" class="close" aria-label="关闭" @click="dismiss" />
      </header>
      <slot />
      <template v-if="confirmLabel">
        <p class="message">{{ message }}</p>
        <div class="confirm-actions">
          <component :is="'button'" class="catalog-action cancel" :disabled="busy" @click="dismiss">取消</component>
          <component :is="'button'" class="catalog-action danger" :disabled="busy" @click="emit('confirm')">
            {{ confirmLabel }}
          </component>
        </div>
      </template>
    </section>
  </uni-popup>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'

const props = defineProps<{
  open: boolean
  title: string
  confirmLabel?: string
  message?: string
  busy?: boolean
}>()

const emit = defineEmits<{ 'update:open': [boolean]; confirm: [] }>()
const popup = ref<{ open: () => void; close: () => void }>()
const panel = ref<HTMLElement>()
let visible = false
let trigger: HTMLElement | null = null

watch(() => props.open, (open) => {
  if (open && !visible) {
    trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    popup.value?.open()
  } else if (!open && visible) {
    popup.value?.close()
  }
}, { flush: 'post' })

watch([panel, () => props.title], async ([element]) => {
  if (!props.open || !element) return
  await nextTick()
  const target = element.querySelector<HTMLElement>('.cancel') ?? element
  target.focus({ preventScroll: true })
})

function onChange({ show }: { show: boolean }) {
  visible = show
  if (!show) {
    dismiss()
    trigger?.focus({ preventScroll: true })
    trigger = null
  }
}

function dismiss() {
  if (!props.busy) emit('update:open', false)
}

function keepFocus(event: KeyboardEvent) {
  const buttons = Array.from(panel.value?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])
  const first = buttons[0]
  const last = buttons[buttons.length - 1]
  if (!first) {
    event.preventDefault()
    return
  }

  const current = document.activeElement
  if (event.shiftKey && (current === first || current === panel.value)) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && current === last) {
    event.preventDefault()
    first.focus()
  }
}
</script>

<style lang="scss" scoped>
.panel {
  width: min(100vw, 520px);
  max-height: min(84vh, 84dvh);
  margin-inline: auto;
  overflow: auto;
  box-sizing: border-box;
  padding: 10px 20px calc(24px + env(safe-area-inset-bottom, 0px));
  border-radius: 24px 24px 0 0;
  background: var(--surface);
  color: var(--ink);
  box-shadow: var(--shadow-float);
  overscroll-behavior: contain;
}

.panel:focus { outline: none; }

.grabber {
  width: 36px;
  height: 4px;
  margin: 0 auto 10px;
  border-radius: var(--r-pill);
  background: rgba(24, 24, 27, 0.14);
}

.confirmation {
  width: min(calc(100vw - 32px), 360px);
  padding: 22px;
  border-radius: 22px;
}

.heading {
  display: flex;
  min-height: 40px;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-2);
  margin-bottom: var(--sp-3);
}

.heading h2 {
  margin: 0;
  font: 600 var(--fs-title)/1.25 var(--font-display);
  letter-spacing: -0.02em;
}

.close {
  position: relative;
  width: 34px;
  height: 34px;
  border: 0;
  border-radius: var(--r-pill);
  background: var(--canvas);
  color: var(--ink-2);
  cursor: pointer;
}

.close::before, .close::after {
  position: absolute;
  top: 50%;
  left: calc(50% - 6px);
  width: 12px;
  height: 1.5px;
  border-radius: 2px;
  transform: rotate(45deg);
  background: currentColor;
  content: "";
}

.close::after { transform: rotate(-45deg); }

.message {
  margin: 0 0 var(--sp-6);
  color: var(--ink-2);
  font-size: var(--fs-action);
  line-height: 1.6;
}

.confirm-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.cancel {
  border: 1px solid var(--line-strong);
  background: var(--surface);
  color: var(--ink);
  box-shadow: none;
}

.danger {
  background: var(--accent);
  color: var(--on-brand);
  box-shadow: none;
}

.confirm-actions button:disabled { opacity: .55; }

:deep(.popup-choices) { display: grid; gap: 10px; }
:deep(.popup-choices.categories) { grid-template-columns: repeat(2, minmax(0, 1fr)); }

:deep(.popup-choice) {
  min-height: 48px;
  padding: 0 var(--sp-4);
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--bg);
  color: var(--ink);
  font: 500 var(--fs-body)/1.3 var(--font-display);
  cursor: pointer;
  transition: transform 0.15s var(--ease-out), background-color 0.15s ease, border-color 0.15s ease;
}

:deep(.popup-choice:active) {
  transform: scale(0.98);
}

:deep(.popup-choice[aria-pressed='true']) {
  border-color: var(--brand);
  background: var(--brand);
  color: var(--on-brand);
}

:deep(.popup-choice.destructive) {
  background: var(--accent-soft);
  border-color: transparent;
  color: var(--accent);
}
</style>
