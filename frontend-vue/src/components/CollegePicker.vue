<script setup>
// 전공·일반선택을 고른 뒤 단과대학을 고르는 화면 (교양은 단과대학이 없어 이 화면을 거치지 않는다)
import { ref, computed, onMounted } from "vue";
import { api, CATEGORY_LABEL } from "../api";
import { fetchData } from "../ui";

const props = defineProps({ category: { type: String, required: true } });
const colleges = ref([]);
onMounted(() => fetchData(async () => (colleges.value = await api.colleges())));
const count = (c) => c.byCategory[props.category] ?? 0;
// 판매중이 가장 많은 단과대학을 파란 카드로 강조
const top = computed(() => Math.max(0, ...colleges.value.map(count)));
</script>

<template>
  <section class="hero">
        <h1>{{ CATEGORY_LABEL[category] }} 교재 · 단과대학 선택</h1>
    <p class="muted">
      단과대학을 고르세요. <a :href="`#/all/${category}`">단과대학 구분 없이 {{ CATEGORY_LABEL[category] }} 전체 보기</a>
    </p>
  </section>
  <div class="colleges">
    <a
      v-for="c in colleges.filter((x) => x.code !== 'ETC' || count(x))"
      :key="c.code"
      :href="`#/c/${c.code}/${category}`"
      :class="['folder', 'college', { empty: !count(c), hl: count(c) && count(c) === top }]"
    >
      <span class="paper"></span>
      <span class="folder-body">
        <strong>{{ c.name }}</strong>
        <span class="count">{{ count(c) ? `판매중 ${count(c)}권` : "판매중 교재 없음" }}</span>
      </span>
    </a>
  </div>
</template>
