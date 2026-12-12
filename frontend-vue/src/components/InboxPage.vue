<script setup>
// 쪽지함: 내가 구매자·판매자로 참여한 대화를 한곳에 모은다. 왼쪽 목록, 오른쪽 대화창.
import { ref, computed, onMounted } from "vue";
import { api, when } from "../api";
import { go, fetchData } from "../ui";
import RequestChat from "./RequestChat.vue";
import StatusBadge from "./StatusBadge.vue";
import Icon from "./Icon.vue";

const props = defineProps({ id: { type: Number, default: undefined } });
const items = ref([]);
const loaded = ref(false);
const filter = ref("ALL");
const shown = computed(() => (filter.value === "ALL" ? items.value : items.value.filter((c) => c.role === filter.value)));
const current = computed(() => items.value.find((c) => c.requestId === props.id));
const totalUnread = computed(() => items.value.reduce((n, c) => n + c.unread, 0));

async function load() {
  items.value = await api.inbox();
  loaded.value = true;
}
onMounted(() => fetchData(load));
// 대화창이 쪽지를 불러오면(=읽음 처리) 목록의 안 읽은 수도 다시 센다
const refresh = () => load().catch(() => {});
</script>

<template>
  <section class="inbox">
    <div :class="['inbox-list', 'card', { hide: id }]">
      <div class="row">
        <h1>쪽지함</h1>
        <small v-if="totalUnread" class="nav-count">{{ totalUnread }}</small>
      </div>
      <div class="tabs" role="tablist" aria-label="역할">
        <button v-for="(label, k) in { ALL: '전체', BUYER: '구매', SELLER: '판매' }" :key="k" :class="['tab', 'small', { active: filter === k }]" @click="filter = k">
          {{ label }}
        </button>
      </div>
      <p v-if="loaded && !shown.length" class="muted">아직 대화가 없습니다. 교재에 구매 요청을 보내거나 받으면 여기에 모입니다.</p>
      <ul class="convos">
        <li v-for="c in shown" :key="c.requestId">
          <a :href="`#/messages/${c.requestId}`" :class="['convo', { on: c.requestId === id, unread: c.unread }]">
            <span class="convo-thumb"><img v-if="c.listing.thumbnailUrl" :src="c.listing.thumbnailUrl" alt="" /><Icon v-else name="book" /></span>
            <span class="convo-main">
              <span class="row">
                <strong>{{ c.otherName }}</strong>
                <small class="muted">{{ c.lastMessage ? when(c.lastMessage.createdAt) : "" }}</small>
              </span>
              <small class="convo-title">{{ c.role === "BUYER" ? "구매" : "판매" }} · {{ c.listing.title }}</small>
              <span class="row">
                <small class="convo-last">{{ c.lastMessage ? (c.lastMessage.mine ? "나: " : "") + c.lastMessage.body : "아직 쪽지가 없습니다" }}</small>
                <span v-if="c.unread" class="nav-count">{{ c.unread }}</span>
              </span>
            </span>
          </a>
        </li>
      </ul>
    </div>

    <div :class="['inbox-chat', 'card', { hide: !id }]">
      <template v-if="current">
        <div class="row chat-head">
          <button class="icon-btn back-btn" @click="go('/messages')" aria-label="목록으로"><Icon name="back" /></button>
          <div>
            <strong>{{ current.otherName }}</strong>
            <small class="muted"> · {{ current.role === "BUYER" ? "판매자" : "구매자" }}</small>
            <p class="muted"><a :href="`#/listings/${current.listing.id}`">{{ current.listing.title }}</a></p>
          </div>
          <StatusBadge :status="current.requestStatus" kind="request" />
        </div>
        <RequestChat :request-id="current.requestId" :key="current.requestId" @loaded="refresh" />
      </template>
      <p v-else-if="id && loaded" class="muted">대화를 찾을 수 없습니다.</p>
      <div v-else class="empty-chat muted"><Icon name="message" :size="36" /><p>왼쪽에서 대화를 고르세요.</p></div>
    </div>
  </section>
</template>
