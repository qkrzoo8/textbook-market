<script setup>
// 헤더의 알림 아이콘. 30초마다 안 읽은 알림 수를 확인한다.
import { ref, onMounted, onBeforeUnmount, watch } from "vue";
import { api } from "../api";
import { ui } from "../ui";
import Icon from "./Icon.vue";

const count = ref(0);
let timer;
async function refresh() {
  try {
    count.value = (await api.unreadCount()).count;
  } catch {
    // 로그인 만료 등은 다른 화면에서 안내하므로 조용히 넘어간다
  }
}
onMounted(() => {
  refresh();
  timer = setInterval(refresh, 30000);
});
onBeforeUnmount(() => clearInterval(timer));
// 화면을 옮길 때마다(예: 알림을 읽은 뒤) 다시 확인
watch(() => ui.route.path, refresh);
</script>

<template>
  <a href="#/notifications" :class="['bell', { on: ui.route.parts[0] === 'notifications' }]" :aria-label="`알림 ${count}개 안 읽음`">
    <Icon name="bell" />알림<span v-if="count" class="bell-count">{{ count > 99 ? "99+" : count }}</span>
  </a>
</template>
