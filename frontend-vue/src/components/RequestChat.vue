<script setup>
// 구매 요청 하나에 묶인 쪽지 창. 열려 있는 동안 30초마다 새 쪽지를 확인한다.
import { ref, onMounted, onUnmounted, nextTick } from "vue";
import { api, when } from "../api";
import { ui, run } from "../ui";

const props = defineProps({ requestId: { type: Number, required: true } });
// 불러올 때마다 알려서, 쪽지함이 안 읽은 수를 다시 셀 수 있게 한다
const emit = defineEmits(["loaded"]);
const items = ref([]);
const canSend = ref(false);
const loaded = ref(false);
const text = ref("");
const box = ref(null);

async function load() {
  const r = await api.messages(props.requestId);
  const grew = r.items.length !== items.value.length;
  items.value = r.items;
  canSend.value = r.canSend;
  loaded.value = true;
  emit("loaded");
  if (grew) {
    await nextTick();
    if (box.value) box.value.scrollTop = box.value.scrollHeight;
  }
}

let timer;
onMounted(() => {
  load().catch(() => {});
  timer = setInterval(() => load().catch(() => {}), 30000);
});
onUnmounted(() => clearInterval(timer));

function send() {
  const body = text.value.trim();
  if (!body) return;
  run(async () => {
    await api.sendMessage(props.requestId, body);
    text.value = "";
    await load();
  });
}
</script>

<template>
  <div class="chat">
    <div ref="box" class="chat-log" aria-live="polite">
      <p v-if="loaded && !items.length" class="muted"><small>아직 쪽지가 없습니다. 거래 시간·장소를 정해 보세요.</small></p>
      <div v-for="m in items" :key="m.id" :class="['bubble', { mine: m.mine }]">
        <small v-if="!m.mine" class="who">{{ m.senderName }}</small>
        <p>{{ m.body }}</p>
        <small class="muted">{{ when(m.createdAt) }}</small>
      </div>
    </div>
    <form v-if="canSend" class="chat-form" @submit.prevent="send">
      <label class="sr-only" :for="`chat-${requestId}`">쪽지 내용</label>
      <input :id="`chat-${requestId}`" v-model="text" maxlength="500" placeholder="쪽지 보내기" autocomplete="off" />
      <button class="small" :disabled="ui.busy || !text.trim()">보내기</button>
    </form>
    <p v-else-if="loaded" class="muted"><small>끝난 거래라 쪽지를 더 보낼 수 없습니다.</small></p>
  </div>
</template>
