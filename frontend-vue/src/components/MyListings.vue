<script setup>
import { ref, onMounted } from "vue";
import { api, won, when } from "../api";
import { run, fetchData } from "../ui";
import StatusBadge from "./StatusBadge.vue";
const items = ref([]);
onMounted(() => fetchData(async () => (items.value = await api.myListings())));
</script>
<template>
  <section class="card">
    <div class="row"><h1>내 판매</h1><a class="button" href="#/sell">+ 판매 등록</a></div>
    <p v-if="!items.length" class="muted">등록한 교재가 없습니다.</p>
    <table v-else>
      <thead><tr><th>교재</th><th>가격</th><th>상태</th><th>대기 요청</th><th>등록일</th></tr></thead>
      <tbody>
        <tr v-for="l in items" :key="l.id">
          <td><a :href="`#/listings/${l.id}`">{{ l.title }}</a> <span v-if="l.hidden" class="badge hidden">숨김</span></td>
          <td>{{ won(l.price) }}</td>
          <td><StatusBadge :status="l.status" /></td>
          <td>{{ l.pendingCount ? `${l.pendingCount}건` : "-" }}</td>
          <td><small>{{ when(l.createdAt) }}</small></td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
