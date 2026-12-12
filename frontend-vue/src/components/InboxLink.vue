<script setup>
// 사이드바의 쪽지함 메뉴. 30초마다, 그리고 화면을 옮길 때마다 안 읽은 쪽지 수를 확인한다.
import { ref, onMounted, onBeforeUnmount, watch } from "vue";
import { api } from "../api";
import { ui } from "../ui";
import Icon from "./Icon.vue";

const count = ref(0);
let timer;
async function refresh() {
  try {
    count.value = (await api.messageUnreadCount()).count;
  } catch {
    // 로그인 만료 등은 다른 화면에서 안내한다
  }
}
onMounted(() => {
  refresh();
  timer = setInterval(refresh, 30000);
});
onBeforeUnmount(() => clearInterval(timer));
watch(() => ui.route.path, refresh);
defineExpose({ refresh });
</script>

<template>
  <a href="#/messages" :class="{ on: ui.route.parts[0] === 'messages' }" :aria-label="`쪽지함, 안 읽은 쪽지 ${count}개`">
    <Icon name="message" />쪽지함<span v-if="count" class="nav-count">{{ count > 99 ? "99+" : count }}</span>
  </a>
</template>
