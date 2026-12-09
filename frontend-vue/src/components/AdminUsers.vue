<script setup>
import { ref, onMounted } from "vue";
import { api, when } from "../api";
import { ui, run, fetchData } from "../ui";
const items = ref([]);
const q = ref("");
const load = async () => (items.value = await api.adminUsers(q.value.trim()));
onMounted(() => fetchData(load));
function toggle(u) {
  const text = u.suspended
    ? `${u.name}님의 정지를 해제할까요?`
    : `${u.name}님을 정지할까요? 대기중인 구매 요청은 취소되고 판매중인 글은 숨겨집니다.`;
  if (!confirm(text)) return;
  run(async () => {
    try {
      await api.setSuspended(u.id, !u.suspended);
    } finally {
      await load();
    }
  }, u.suspended ? "정지를 해제했습니다." : "계정을 정지했습니다.");
}
</script>
<template>
  <section class="card">
    <div class="row">
      <h2>회원 관리</h2>
      <form class="search compact" role="search" @submit.prevent="fetchData(load)">
        <input v-model="q" placeholder="이메일·이름 검색" aria-label="회원 검색" />
        <button class="small">검색</button>
      </form>
    </div>
    <table>
      <thead><tr><th>이름</th><th>이메일</th><th>판매/완료</th><th>요청</th><th>처리된 신고</th><th>가입</th><th></th></tr></thead>
      <tbody>
        <tr v-for="u in items" :key="u.id" :class="{ dim: u.suspended }">
          <td>{{ u.name }} <span v-if="u.role === 'ADMIN'" class="chip">관리자</span><span v-if="u.suspended" class="badge hidden">정지</span></td>
          <td><small>{{ u.email }}</small></td>
          <td>{{ u.listingCount }} / {{ u.soldCount }}</td>
          <td>{{ u.requestCount }}</td>
          <td :class="{ 'danger-text': u.resolvedReports }">{{ u.resolvedReports }}</td>
          <td><small>{{ when(u.createdAt) }}</small></td>
          <td>
            <button v-if="u.role !== 'ADMIN'" :class="['small', u.suspended ? '' : 'danger']" :disabled="ui.busy" @click="toggle(u)">
              {{ u.suspended ? "정지 해제" : "정지" }}
            </button>
          </td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
