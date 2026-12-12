<script setup>
// 첫 화면: 교양 · 전공 · 일반선택을 먼저 고른다. 교양은 단과대학과 상관없이 바로 목록으로,
// 전공·일반선택은 다음 화면에서 단과대학을 고른다.
import { ref, computed, onMounted } from "vue";
import { api, getSession, CATEGORY_LABEL } from "../api";
import { go, fetchData } from "../ui";
import Icon from "./Icon.vue";

const counts = ref({});
const q = ref("");
onMounted(() =>
  fetchData(async () => (counts.value = Object.fromEntries((await api.categories()).map((c) => [c.code, c.onSale])))),
);
const total = computed(() => Object.values(counts.value).reduce((a, b) => a + b, 0));
const share = (code) => (total.value ? Math.round(((counts.value[code] || 0) / total.value) * 100) : 0);
const search = () => go(`/all?q=${encodeURIComponent(q.value.trim())}`);
const CARDS = [
  { code: "GENERAL", href: "#/all/GENERAL", desc: "모든 학과 공통 · 단과대학 구분 없음" },
  { code: "MAJOR", href: "#/k/MAJOR", desc: "단과대학 → 학과별 전공 교재" },
  { code: "ELECTIVE", href: "#/k/ELECTIVE", desc: "단과대학별 일반선택 교재" },
];
</script>

<template>
  <div class="with-info">
    <div>
      <section class="hero">
        <h1>선배 교재, 후배에게 이어주기</h1>
        <p class="muted">교양 · 전공 · 일반선택 중에서 먼저 고르세요. 전공과 일반선택은 다음에 단과대학을 고릅니다.</p>
        <form class="search" role="search" @submit.prevent="search">
          <label class="search-box"
            ><Icon name="search" :size="16" /><input v-model="q" placeholder="교재명, 과목명, 저자로 전체 검색" maxlength="50" aria-label="전체 검색"
          /></label>
          <button>검색</button>
          <a class="button secondary" href="#/all">전체 보기</a>
        </form>
        <p v-if="!getSession().user" class="muted">
          <small>둘러보기는 로그인 없이 가능합니다. 구매 요청과 판매 등록은 로그인 후 이용하세요.</small>
        </p>
      </section>
      <div class="folders">
        <a v-for="c in CARDS" :key="c.code" :href="c.href" :class="['folder', 'category', c.code.toLowerCase(), { hl: c.code === 'GENERAL' }]">
          <span class="paper">{{ c.desc }}</span>
          <span class="folder-body">
            <strong>{{ CATEGORY_LABEL[c.code] }}</strong>
            <span class="count">판매중 {{ counts[c.code] || 0 }}권</span>
            <small>{{ c.code === "GENERAL" ? "단과대학 없이 바로 목록" : "단과대학 선택 →" }}</small>
          </span>
        </a>
      </div>
    </div>
    <aside class="info" aria-label="판매 현황">
      <h2>현황</h2>
      <div class="stat-card">
        <span>판매중 교재</span>
        <strong>{{ total }}권</strong>
        <span class="bar"><i style="width: 100%"></i></span>
      </div>
      <div v-for="c in CARDS" :key="c.code" class="stat-card">
        <span>{{ CATEGORY_LABEL[c.code] }}</span>
        <strong>{{ counts[c.code] || 0 }}권 <small class="muted">{{ share(c.code) }}%</small></strong>
        <span :class="['bar', c.code.toLowerCase()]"><i :style="{ width: share(c.code) + '%' }"></i></span>
      </div>
      <h3>태그</h3>
      <p class="tags">
        <a v-for="c in CARDS" :key="c.code" :href="c.href" :class="['chip', c.code.toLowerCase()]">{{ CATEGORY_LABEL[c.code] }}</a>
      </p>
    </aside>
  </div>
</template>
