<script setup>
import { ref, onMounted } from "vue";
import { api, when } from "../api";
import { ui, run, go, fetchData } from "../ui";

const items = ref([]);
const load = async () => (items.value = await api.notifications());
onMounted(() => fetchData(load));

function open(n) {
  run(async () => {
    if (!n.read) await api.readNotification(n.id);
    if (n.listingId) go(`/listings/${n.listingId}`);
    else await load();
  });
}
const readAll = () =>
  run(async () => {
    await api.readAllNotifications();
    await load();
  }, "모든 알림을 읽음으로 표시했습니다.");
</script>

<template>
  <section class="card narrow">
    <div class="row">
      <h1>알림</h1>
      <button class="secondary small" :disabled="ui.busy || !items.some((n) => !n.read)" @click="readAll">모두 읽음</button>
    </div>
    <p v-if="!items.length" class="muted">새 알림이 없습니다.</p>
    <ul class="notes">
      <li v-for="n in items" :key="n.id" :class="{ unread: !n.read }">
        <button class="note" @click="open(n)">
          <span>{{ n.message }}</span>
          <small class="muted">{{ when(n.createdAt) }}</small>
        </button>
      </li>
    </ul>
  </section>
</template>
