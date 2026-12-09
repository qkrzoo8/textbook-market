<script setup>
// 판매글 신고 상자. 펼쳤을 때만 입력란을 보여준다.
import { ref } from "vue";
import { api, REPORT_REASON_LABEL } from "../api";
import { ui, run } from "../ui";

const props = defineProps({ listingId: { type: Number, required: true } });
const open = ref(false);
const reason = ref("FAKE");
const detail = ref("");

function submit() {
  run(async () => {
    await api.report(props.listingId, reason.value, detail.value);
    open.value = false;
    detail.value = "";
  }, "신고가 접수되었습니다. 관리자가 확인합니다.");
}
</script>

<template>
  <section class="card report">
    <button v-if="!open" class="link-plain" @click="open = true">🚩 이 판매글 신고하기</button>
    <form v-else @submit.prevent="submit">
      <h2>신고하기</h2>
      <label>사유
        <select v-model="reason">
          <option v-for="(label, k) in REPORT_REASON_LABEL" :key="k" :value="k">{{ label }}</option>
        </select>
      </label>
      <label>상세 내용 (선택)<textarea v-model="detail" maxlength="500" rows="3"></textarea></label>
      <div class="actions">
        <button class="danger" :disabled="ui.busy">신고 접수</button>
        <button type="button" class="secondary" @click="open = false">닫기</button>
      </div>
    </form>
  </section>
</template>
