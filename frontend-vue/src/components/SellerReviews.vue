<script setup>
// 판매자 프로필: 받은 후기와 평균 평점
import { ref, onMounted } from "vue";
import { api, when, stars } from "../api";
import { fetchData } from "../ui";
const props = defineProps({ id: { type: Number, required: true } });
const data = ref(null);
onMounted(() => fetchData(async () => (data.value = await api.sellerReviews(props.id))));
</script>
<template>
  <section v-if="data" class="card narrow">
    <h1>{{ data.seller.name }}님의 거래 후기</h1>
    <p v-if="data.count">
      <span class="stars big-stars">{{ stars(data.rating) }}</span> <strong>{{ data.rating }}</strong>
      <small class="muted"> / 5 · 후기 {{ data.count }}개</small>
    </p>
    <p v-else class="muted">아직 받은 후기가 없습니다.</p>
    <div v-for="r in data.items" :key="r.id" class="req">
      <div class="row"><span class="stars">{{ stars(r.rating) }}</span><small class="muted">{{ when(r.createdAt) }}</small></div>
      <p v-if="r.comment" class="content">{{ r.comment }}</p>
      <small class="muted">{{ r.buyerName }} · <a :href="`#/listings/${r.listingId}`">{{ r.listingTitle }}</a></small>
    </div>
  </section>
</template>
