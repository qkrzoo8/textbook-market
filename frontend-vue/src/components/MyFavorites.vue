<script setup>
import { ref, onMounted } from "vue";
import { api, won, CATEGORY_LABEL } from "../api";
import { ui, run, fetchData } from "../ui";
import StatusBadge from "./StatusBadge.vue";
const items = ref([]);
const load = async () => (items.value = await api.myFavorites());
onMounted(() => fetchData(load));
const remove = (l) =>
  run(async () => {
    await api.unfavorite(l.id);
    await load();
  }, "찜을 해제했습니다.");
</script>
<template>
  <section class="card">
    <h1>찜한 교재</h1>
    <p v-if="!items.length" class="muted">찜한 교재가 없습니다. 교재 상세에서 ♡를 눌러 보세요.</p>
    <table v-else>
      <thead><tr><th>교재</th><th>분류</th><th>가격</th><th>상태</th><th></th></tr></thead>
      <tbody>
        <tr v-for="l in items" :key="l.id">
          <td><a :href="`#/listings/${l.id}`">{{ l.title }}</a></td>
          <td><small>{{ l.college?.name }} {{ CATEGORY_LABEL[l.category] }}</small></td>
          <td>{{ won(l.price) }}</td>
          <td><StatusBadge :status="l.status" /></td>
          <td><button class="small secondary" :disabled="ui.busy" @click="remove(l)">해제</button></td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
