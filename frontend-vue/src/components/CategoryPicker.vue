<script setup>
// 첫 화면: 교양 · 전공 · 일반선택을 먼저 고른다. 교양은 단과대학과 상관없이 바로 목록으로,
// 전공·일반선택은 다음 화면에서 단과대학을 고른다.
import { ref, onMounted } from "vue";
import { api, getSession, CATEGORY_LABEL } from "../api";
import { go, fetchData } from "../ui";
import Icon from "./Icon.vue";

const counts = ref({});
const q = ref("");
onMounted(() =>
  fetchData(async () => (counts.value = Object.fromEntries((await api.categories()).map((c) => [c.code, c.onSale])))),
);
const search = () => go(`/all?q=${encodeURIComponent(q.value.trim())}`);
const CARDS = [
  { code: "GENERAL", href: "#/all/GENERAL", desc: "모든 학과 공통 · 단과대학 구분 없음" },
  { code: "MAJOR", href: "#/k/MAJOR", desc: "단과대학 → 학과별 전공 교재" },
  { code: "ELECTIVE", href: "#/k/ELECTIVE", desc: "단과대학별 일반선택 교재" },
];
</script>

<template>
  <section class="hero">
    <h1>선배 교재, 후배에게 이어주기</h1>
    <p class="muted">교양 · 전공 · 일반선택 중에서 먼저 고르세요. 전공과 일반선택은 다음에 단과대학을 고릅니다.</p>
    <form class="search" role="search" @submit.prevent="search">
      <input v-model="q" placeholder="교재명, 과목명, 저자로 전체 검색" maxlength="50" aria-label="전체 검색" />
      <button>검색</button>
      <a class="button secondary" href="#/all">전체 보기</a>
    </form>
    <p v-if="!getSession().user" class="muted">
      <small>둘러보기는 로그인 없이 가능합니다. 구매 요청과 판매 등록은 로그인 후 이용하세요.</small>
    </p>
  </section>
  <div class="categories">
    <a v-for="c in CARDS" :key="c.code" :href="c.href" :class="['category', c.code.toLowerCase()]">
      <strong>{{ CATEGORY_LABEL[c.code] }}</strong>
      <small class="muted">{{ c.desc }}</small>
      <span class="count">{{ counts[c.code] || 0 }}<small>권 판매중</small></span>
      <span class="go"><Icon name="arrow" /></span>
    </a>
  </div>
</template>
