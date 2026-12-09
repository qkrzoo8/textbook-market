<script setup>
import { ref, onMounted } from "vue";
import { api, won, CONDITION_LABEL, getSession } from "../api";
import { run } from "../ui";
import StatusBadge from "./StatusBadge.vue";

const items = ref([]);
const q = ref("");
const status = ref("");
const loaded = ref(false);
const load = () =>
  run(async () => {
    items.value = await api.listings({ q: q.value.trim(), status: status.value });
    loaded.value = true;
  });
onMounted(load);
</script>

<template>
  <section class="hero">
    <h1>선배 교재, 후배에게 이어주기</h1>
    <p class="muted">
      판매 등록 → 구매 요청 → 판매자 수락(예약) → 거래 완료. 예약된 교재는 새 요청을 받지 않아 중복 거래가 생기지
      않습니다.
    </p>
    <form class="search" @submit.prevent="load">
      <input v-model="q" placeholder="교재명, 과목명, 저자로 검색" maxlength="50" />
      <select v-model="status" @change="load">
        <option value="">전체 상태</option>
        <option value="ON_SALE">판매중</option>
        <option value="RESERVED">예약중</option>
        <option value="SOLD">거래완료</option>
      </select>
      <button>검색</button>
    </form>
    <p v-if="!getSession().user" class="muted"><small>둘러보기는 로그인 없이 가능합니다. 구매 요청과 판매 등록은 로그인 후 이용하세요.</small></p>
  </section>

  <p v-if="loaded && !items.length" class="card muted">조건에 맞는 교재가 없습니다.</p>
  <div class="cards">
    <a v-for="l in items" :key="l.id" :href="`#/listings/${l.id}`" :class="['item', l.status.toLowerCase()]">
      <div class="row"><StatusBadge :status="l.status" /><span class="price">{{ won(l.price) }}</span></div>
      <h3>{{ l.title }}</h3>
      <p class="muted">
        <small>{{ [l.course, l.author].filter(Boolean).join(" · ") || "과목 정보 없음" }}</small>
      </p>
      <p>
        <small>상태 {{ CONDITION_LABEL[l.condition] }} · 판매자 {{ l.sellerName }}</small>
        <small v-if="l.pendingCount"> · 요청 {{ l.pendingCount }}건</small>
        <small v-if="l.hidden" class="danger-text"> · 숨김</small>
      </p>
    </a>
  </div>
</template>
