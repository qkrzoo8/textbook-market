<script setup>
import { ref, onMounted } from "vue";
import { api, won } from "../api";
import { ui, run, fetchData } from "../ui";
import StatusBadge from "./StatusBadge.vue";
import AdminReports from "./AdminReports.vue";
import AdminUsers from "./AdminUsers.vue";
import AdminStats from "./AdminStats.vue";
const tab = ref("stats");
const items = ref([]);
const load = async () => (items.value = await api.listings({ includeHidden: "1", size: 50 }));
onMounted(() => fetchData(load));
function toggle(l) {
  const reason = l.hidden ? "" : prompt("숨김 사유를 입력하세요", "운영 정책 위반");
  if (reason === null) return;
  run(async () => {
    try {
      await api.setHidden(l.id, !l.hidden, reason);
    } finally {
      await load();
    }
  }, l.hidden ? "숨김을 해제했습니다." : "판매글을 숨겼습니다.");
}
</script>
<template>
  <h1>관리자</h1>
  <div class="tabs">
    <button :class="['tab', { active: tab === 'stats' }]" @click="tab = 'stats'">현황</button>
    <button :class="['tab', { active: tab === 'reports' }]" @click="tab = 'reports'">신고함</button>
    <button :class="['tab', { active: tab === 'users' }]" @click="tab = 'users'">회원</button>
    <button :class="['tab', { active: tab === 'listings' }]" @click="tab = 'listings'">판매글 관리</button>
  </div>
  <AdminStats v-if="tab === 'stats'" />
  <AdminReports v-else-if="tab === 'reports'" />
  <AdminUsers v-else-if="tab === 'users'" />
  <section v-else class="card">
    <h2>판매글 관리</h2>
    <p class="muted"><small>숨긴 판매글은 목록과 상세에서 사라지고 새 구매 요청·수락이 막힙니다. 판매자 본인과 관리자만 볼 수 있습니다.</small></p>
    <table>
      <thead><tr><th>교재</th><th>판매자</th><th>가격</th><th>상태</th><th>공개</th><th></th></tr></thead>
      <tbody>
        <tr v-for="l in items" :key="l.id" :class="{ dim: l.hidden }">
          <td><a :href="`#/listings/${l.id}`">{{ l.title }}</a></td>
          <td>{{ l.sellerName }}</td>
          <td>{{ won(l.price) }}</td>
          <td><StatusBadge :status="l.status" /></td>
          <td>{{ l.hidden ? `숨김 (${l.hiddenReason})` : "공개" }}</td>
          <td>
            <button :class="['small', l.hidden ? '' : 'danger']" :disabled="ui.busy" @click="toggle(l)">
              {{ l.hidden ? "숨김 해제" : "숨기기" }}
            </button>
          </td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
