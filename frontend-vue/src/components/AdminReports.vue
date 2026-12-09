<script setup>
// 관리자 신고함: 처리 대기 신고를 처리(글 숨김) 또는 기각한다.
import { ref, onMounted } from "vue";
import { api, when, REPORT_REASON_LABEL, REPORT_STATUS_LABEL } from "../api";
import { ui, run, fetchData } from "../ui";

const status = ref("OPEN");
const items = ref([]);
const load = async () => (items.value = await api.adminReports(status.value));
onMounted(() => fetchData(load));

function handle(r, action) {
  const note = prompt(action === "resolve" ? "처리 메모 (글이 숨겨집니다)" : "기각 사유", "");
  if (note === null) return;
  run(async () => {
    try {
      await (action === "resolve" ? api.resolveReport(r.id, note) : api.dismissReport(r.id, note));
    } finally {
      await load();
    }
  }, action === "resolve" ? "신고를 처리하고 글을 숨겼습니다." : "신고를 기각했습니다.");
}
</script>

<template>
  <section class="card">
    <div class="row">
      <h2>신고함</h2>
      <select v-model="status" @change="fetchData(load)" aria-label="신고 상태">
        <option value="OPEN">처리 대기</option>
        <option value="RESOLVED">처리됨</option>
        <option value="DISMISSED">기각</option>
        <option value="">전체</option>
      </select>
    </div>
    <p v-if="!items.length" class="muted">해당하는 신고가 없습니다.</p>
    <table v-else>
      <thead><tr><th>판매글</th><th>사유</th><th>신고자</th><th>접수</th><th>상태</th><th></th></tr></thead>
      <tbody>
        <tr v-for="r in items" :key="r.id">
          <td><a :href="`#/listings/${r.listingId}`">{{ r.listingTitle }}</a></td>
          <td>
            {{ REPORT_REASON_LABEL[r.reason] }}
            <div v-if="r.detail"><small class="muted">{{ r.detail }}</small></div>
          </td>
          <td>{{ r.reporterName }}</td>
          <td><small>{{ when(r.createdAt) }}</small></td>
          <td>
            {{ REPORT_STATUS_LABEL[r.status] }}
            <div v-if="r.resolutionNote"><small class="muted">{{ r.resolutionNote }}</small></div>
          </td>
          <td>
            <div v-if="r.status === 'OPEN'" class="actions">
              <button class="small danger" :disabled="ui.busy" @click="handle(r, 'resolve')">처리</button>
              <button class="small secondary" :disabled="ui.busy" @click="handle(r, 'dismiss')">기각</button>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
