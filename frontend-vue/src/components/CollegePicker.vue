<script setup>
// 목록 첫 화면: 단과대학을 먼저 고른다
import { ref, onMounted } from "vue";
import { api, getSession } from "../api";
import { run, go, fetchData } from "../ui";

const colleges = ref([]);
const q = ref("");
onMounted(() => fetchData(async () => (colleges.value = await api.colleges())));
const search = () => go(`/all?q=${encodeURIComponent(q.value.trim())}`);
</script>

<template>
  <section class="hero">
    <h1>선배 교재, 후배에게 이어주기</h1>
    <p class="muted">단과대학을 고르면 교양 · 전공 · 일반선택 교재를 나눠서 볼 수 있어요.</p>
    <form class="search" role="search" @submit.prevent="search">
      <input v-model="q" placeholder="교재명, 과목명, 저자로 전체 검색" maxlength="50" aria-label="전체 검색" />
      <button>검색</button>
      <a class="button secondary" href="#/all">전체 보기</a>
    </form>
    <p v-if="!getSession().user" class="muted">
      <small>둘러보기는 로그인 없이 가능합니다. 구매 요청과 판매 등록은 로그인 후 이용하세요.</small>
    </p>
  </section>
  <div class="colleges">
    <a v-for="c in colleges" :key="c.code" :href="`#/c/${c.code}`" class="college">
      <strong>{{ c.name }}</strong>
      <span class="count">{{ c.onSale ? `판매중 ${c.onSale}권` : "판매중 교재 없음" }}</span>
      <small v-if="c.onSale" class="muted">
        교양 {{ c.byCategory.GENERAL }} · 전공 {{ c.byCategory.MAJOR }} · 일반선택 {{ c.byCategory.ELECTIVE }}
      </small>
    </a>
  </div>
</template>
