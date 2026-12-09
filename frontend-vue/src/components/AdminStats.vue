<script setup>
import { ref, onMounted } from "vue";
import { api, LISTING_LABEL } from "../api";
import { run, fetchData } from "../ui";
const s = ref(null);
onMounted(() => fetchData(async () => (s.value = await api.adminStats())));
</script>
<template>
  <section v-if="s" class="card">
    <h2>운영 현황</h2>
    <div class="stats">
      <div class="stat"><span>회원</span><strong>{{ s.users }}</strong><small v-if="s.suspendedUsers">정지 {{ s.suspendedUsers }}</small></div>
      <div v-for="(label, k) in LISTING_LABEL" :key="k" class="stat"><span>{{ label }}</span><strong>{{ s.listings[k] || 0 }}</strong></div>
      <div class="stat"><span>숨김</span><strong>{{ s.hiddenListings }}</strong></div>
      <div class="stat" :class="{ alert: s.openReports }"><span>처리 대기 신고</span><strong>{{ s.openReports }}</strong></div>
      <div class="stat"><span>최근 7일 거래 완료</span><strong>{{ s.completedLast7Days }}</strong></div>
      <div class="stat"><span>평균 후기 평점</span><strong>{{ s.averageRating ?? "-" }}</strong></div>
    </div>
    <h3>교재가 많은 단과대학</h3>
    <ol><li v-for="c in s.topColleges" :key="c.name">{{ c.name }} <small class="muted">{{ c.count }}권</small></li></ol>
  </section>
</template>
