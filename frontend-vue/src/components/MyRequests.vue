<script setup>
import { ref, onMounted } from "vue";
import { api, won, when, stars } from "../api";
import { ui, run, fetchData } from "../ui";
import StatusBadge from "./StatusBadge.vue";
const items = ref([]);
const load = async () => (items.value = await api.myRequests());
onMounted(() => fetchData(load));
function cancel(r) {
  const text = r.status === "ACCEPTED" ? "예약을 취소할까요? 교재는 다시 판매중이 됩니다." : "구매 요청을 취소할까요?";
  if (!confirm(text)) return;
  run(async () => {
    try {
      await api.cancel(r.id);
    } finally {
      await load();
    }
  }, "구매 요청을 취소했습니다.");
}
</script>
<template>
  <section class="card">
    <h1>내 구매 요청</h1>
    <p v-if="!items.length" class="muted">보낸 요청이 없습니다. <a href="#/">교재 찾기</a></p>
    <table v-else>
      <thead><tr><th>교재</th><th>판매자</th><th>가격</th><th>요청 상태</th><th>요청일</th><th></th></tr></thead>
      <tbody>
        <tr v-for="r in items" :key="r.id">
          <td><a :href="`#/listings/${r.listingId}`">{{ r.listing.title }}</a></td>
          <td>{{ r.listing.sellerName }}</td>
          <td>{{ won(r.listing.price) }}</td>
          <td><StatusBadge :status="r.status" kind="request" /></td>
          <td><small>{{ when(r.createdAt) }}</small></td>
          <td>
            <span v-if="r.review" class="stars" :title="`${r.review.rating}점`">{{ stars(r.review.rating) }}</span>
            <a v-else-if="r.status === 'COMPLETED'" class="button small" :href="`#/listings/${r.listingId}`">후기 쓰기</a>
            <button v-if="['PENDING', 'ACCEPTED'].includes(r.status)" class="small secondary" :disabled="ui.busy" @click="cancel(r)">
              취소
            </button>
          </td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
