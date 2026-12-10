<script setup>
// 교재명으로 실제 책을 찾아 표지를 고른다. 고르면 부모에게 { thumbnail, authors, publisher } 를 넘긴다.
import { ref } from "vue";
import { api } from "../api";
import { notify } from "../ui";

const props = defineProps({ initial: { type: String, default: "" }, disabled: { type: Boolean, default: false } });
const emit = defineEmits(["pick"]);
const open = ref(false);
const q = ref("");
const items = ref([]);
const loading = ref(false);
const searched = ref(false);

function toggle() {
  open.value = !open.value;
  if (open.value && !q.value) q.value = props.initial;
  if (open.value && q.value.trim().length >= 2 && !searched.value) search();
}
async function search() {
  if (q.value.trim().length < 2) return notify("검색어를 두 글자 이상 입력하세요.", "error");
  loading.value = true;
  try {
    items.value = (await api.bookSearch(q.value.trim())).items;
    searched.value = true;
  } catch (e) {
    notify(e.message, "error");
  } finally {
    loading.value = false;
  }
}
function pick(b) {
  emit("pick", b);
  open.value = false;
}
</script>

<template>
  <div class="cover-search">
    <button type="button" class="secondary small" :disabled="disabled" :aria-expanded="open" @click="toggle">
      🔍 실제 표지 찾기
    </button>
    <div v-if="open" class="cover-panel">
      <div class="row">
        <label class="sr-only" for="cover-q">책 검색어</label>
        <input id="cover-q" v-model="q" placeholder="교재명 또는 ISBN" @keydown.enter.prevent="search" />
        <button type="button" class="small" :disabled="loading" @click="search">{{ loading ? "찾는 중…" : "검색" }}</button>
      </div>
      <p v-if="searched && !items.length && !loading" class="muted"><small>표지가 있는 결과가 없습니다. 사진을 직접 올려주세요.</small></p>
      <ul class="cover-results">
        <li v-for="(b, i) in items" :key="i">
          <button type="button" @click="pick(b)">
            <img :src="b.thumbnail" alt="" referrerpolicy="no-referrer" loading="lazy" />
            <span>
              <strong>{{ b.title }}</strong>
              <small class="muted">{{ [b.authors.join(", "), b.publisher].filter(Boolean).join(" · ") }}</small>
            </span>
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>
