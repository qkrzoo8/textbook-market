<script setup>
// 판매 등록·수정 폼의 사진 칸. 실제 업로드·삭제는 부모(ListingForm)가 한다.
import { ACCEPT } from "../image";

const props = defineProps({
  photos: { type: Array, default: () => [] }, // { key, url, label }
  max: { type: Number, default: 5 },
  disabled: { type: Boolean, default: false },
});
const emit = defineEmits(["add", "remove"]);

function pick(e) {
  const files = [...e.target.files].slice(0, props.max - props.photos.length);
  e.target.value = "";
  if (files.length) emit("add", files);
}
</script>

<template>
  <fieldset class="photos">
    <legend>책 사진 <small class="muted">({{ photos.length }}/{{ max }}, 표지·필기·모서리 상태가 보이게)</small></legend>
    <ul class="photo-grid">
      <li v-for="p in photos" :key="p.key">
        <img :src="p.url" :alt="p.label" />
        <button type="button" class="small secondary" :disabled="disabled" :aria-label="`${p.label} 삭제`" @click="emit('remove', p.key)">
          삭제
        </button>
      </li>
      <li v-if="photos.length < max">
        <label class="photo-add">
          <span>＋ 사진 추가</span>
          <input type="file" :accept="ACCEPT" multiple class="sr-only" :disabled="disabled" @change="pick" />
        </label>
      </li>
    </ul>
  </fieldset>
</template>
