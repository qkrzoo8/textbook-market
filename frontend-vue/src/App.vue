<script setup>
import { ref, computed, watchEffect, onMounted } from "vue";
import { api, getSession, onSessionChange, clearSession, CATEGORY_LABEL } from "./api";
import { ui, go, notify } from "./ui";
import AuthPanel from "./components/AuthPanel.vue";
import ListingList from "./components/ListingList.vue";
import ListingDetail from "./components/ListingDetail.vue";
import ListingForm from "./components/ListingForm.vue";
import MyListings from "./components/MyListings.vue";
import MyRequests from "./components/MyRequests.vue";
import AdminPanel from "./components/AdminPanel.vue";
import CollegePicker from "./components/CollegePicker.vue";
import CategoryPicker from "./components/CategoryPicker.vue";
import NotificationBell from "./components/NotificationBell.vue";
import InboxLink from "./components/InboxLink.vue";
import InboxPage from "./components/InboxPage.vue";
import Icon from "./components/Icon.vue";
import NotificationList from "./components/NotificationList.vue";
import MyFavorites from "./components/MyFavorites.vue";
import AccountPage from "./components/AccountPage.vue";
import SellerReviews from "./components/SellerReviews.vue";

const user = ref(getSession().user);
onSessionChange((s) => (user.value = s.user));

const view = computed(() => {
  const [a, b, c] = ui.route.parts;
  if (!a) return { name: "home" };
  if (a === "all") return { name: "list", category: b };
  // 전공·일반선택은 단과대학을 먼저 고른다 (교양은 #/all/GENERAL 로 바로 목록)
  if (a === "k" && (b === "MAJOR" || b === "ELECTIVE")) return { name: "colleges", category: b };
  if (a === "c" && b) return { name: "list", college: b, category: c };
  if (a === "login") return { name: "login" };
  if (a === "sell") return { name: "form" };
  if (a === "listings" && b && c === "edit") return { name: "form", id: Number(b) };
  if (a === "listings" && b) return { name: "detail", id: Number(b) };
  if (a === "my" && b === "listings") return { name: "myListings" };
  if (a === "my" && b === "requests") return { name: "myRequests" };
  if (a === "my" && b === "favorites") return { name: "myFavorites" };
  if (a === "admin") return { name: "admin" };
  if (a === "notifications") return { name: "notifications" };
  if (a === "messages") return { name: "inbox", id: b ? Number(b) : undefined };
  if (a === "me") return { name: "account" };
  if (a === "users" && b) return { name: "seller", id: Number(b) };
  return { name: "notFound" };
});
// 화면마다 브라우저 탭 제목을 바꿔 뒤로가기 기록과 스크린리더에서 구분되게 한다
const TITLES = {
  home: "교양·전공·일반선택",
  colleges: "단과대학 선택",
  list: "교재 목록",
  detail: "교재 상세",
  form: "판매 등록",
  login: "로그인",
  myListings: "내 판매",
  myRequests: "내 구매 요청",
  myFavorites: "찜한 교재",
  notifications: "알림",
  inbox: "쪽지함",
  account: "내 정보",
  admin: "관리자",
  seller: "판매자 후기",
  notFound: "없는 페이지",
};
watchEffect(() => (document.title = `${TITLES[view.value.name] || "책다리"} | 책다리`));
const needsLogin = computed(() => ["form", "myListings", "myRequests", "myFavorites", "admin", "notifications", "account", "inbox"].includes(view.value.name));

// 위쪽 경로 표시: 교재 찾기 › 전공 › 공과대학
const collegeNames = ref({});
onMounted(async () => {
  const list = await api.colleges().catch(() => []);
  collegeNames.value = Object.fromEntries(list.map((c) => [c.code, c.name]));
});
const crumbs = computed(() => {
  const v = view.value;
  const find = { label: "교재 찾기", href: "#/" };
  if (v.name === "home") return [find];
  if (v.name === "colleges") return [find, { label: CATEGORY_LABEL[v.category], href: `#/k/${v.category}` }];
  if (v.name === "list") {
    const c = [find];
    if (v.category) c.push({ label: CATEGORY_LABEL[v.category] || "전체", href: v.category === "GENERAL" ? "#/all/GENERAL" : `#/k/${v.category}` });
    if (v.college) c.push({ label: collegeNames.value[v.college] || v.college, href: `#/c/${v.college}/${v.category || ""}` });
    if (!v.category && !v.college) c.push({ label: "전체", href: "#/all" });
    return c;
  }
  if (v.name === "detail") return [find, { label: "교재 상세", href: location.hash }];
  return [{ label: TITLES[v.name] || "책다리", href: location.hash }];
});
const subOn = (code) => ["colleges", "list"].includes(view.value.name) && view.value.category === code;
const back = () => (history.length > 1 ? history.back() : go("/"));

const mainEl = ref(null);
const focusMain = () => mainEl.value?.focus();
function logout() {
  clearSession();
  notify("로그아웃했습니다.");
  go("/");
}
</script>

<template>
  <a class="skip" href="#main" @click.prevent="focusMain">본문으로 건너뛰기</a>
  <div v-if="ui.busy || ui.loading" class="busy-bar" role="progressbar" aria-label="처리 중"></div>
  <div class="shell">
    <aside class="sidebar">
      <a class="brand" href="#/"><span class="brand-mark"><Icon name="book" :size="18" /></span>책다리</a>
      <nav aria-label="주 메뉴">
        <a href="#/" :class="{ on: view.name === 'home' }"><Icon name="home" />교재 찾기</a>
        <div class="sub">
          <a href="#/all/GENERAL" :class="{ on: subOn('GENERAL') }">교양</a>
          <a href="#/k/MAJOR" :class="{ on: subOn('MAJOR') }">전공</a>
          <a href="#/k/ELECTIVE" :class="{ on: subOn('ELECTIVE') }">일반선택</a>
        </div>
        <template v-if="user">
          <a href="#/sell" :class="{ on: view.name === 'form' }"><Icon name="plus" />판매 등록</a>
          <a href="#/my/listings" :class="{ on: view.name === 'myListings' }"><Icon name="tag" />내 판매</a>
          <a href="#/my/requests" :class="{ on: view.name === 'myRequests' }"><Icon name="bag" />내 구매 요청</a>
          <InboxLink :key="user.id" />
          <a href="#/my/favorites" :class="{ on: view.name === 'myFavorites' }"><Icon name="heart" />찜</a>
          <a v-if="user.role === 'ADMIN'" href="#/admin" :class="{ on: view.name === 'admin' }"><Icon name="shield" />관리자</a>
        </template>
      </nav>
      <div class="side-foot">
        <template v-if="user">
          <NotificationBell :key="user.id" />
          <div class="profile">
            <span class="avatar" aria-hidden="true">{{ user.name.slice(0, 1) }}</span>
            <a href="#/me" class="me-link"
              ><strong>{{ user.name }}<em v-if="user.role === 'ADMIN'"> · 관리자</em></strong><small>{{ user.email }}</small></a
            >
            <button class="icon-btn" @click="logout" aria-label="로그아웃" title="로그아웃"><Icon name="logout" /></button>
          </div>
        </template>
        <p v-else class="muted"><small>중고 교재 거래<br />선배 교재, 후배에게</small></p>
      </div>
    </aside>

    <div class="column">
      <header class="top">
        <nav class="crumbs" aria-label="현재 위치">
          <button v-if="view.name !== 'home'" class="icon-btn" @click="back" aria-label="뒤로"><Icon name="back" /></button>
          <template v-for="(c, i) in crumbs" :key="i">
            <Icon v-if="i" name="chevron" :size="14" class="sep" />
            <a :href="c.href" :aria-current="i === crumbs.length - 1 ? 'page' : undefined"><Icon v-if="!i" name="folder" :size="16" />{{ c.label }}</a>
          </template>
        </nav>
        <div class="top-actions">
          <a v-if="user" href="#/sell" class="button dark"><Icon name="plus" :size="16" />판매 등록</a>
          <a v-else href="#/login" class="button dark">로그인 / 회원가입</a>
        </div>
      </header>

  <main id="main" tabindex="-1" ref="mainEl">
    <div v-if="ui.message" :role="ui.kind === 'error' ? 'alert' : 'status'" :class="['message', ui.kind]">
      {{ ui.message }} <button class="link" @click="ui.message = ''" aria-label="닫기">✕</button>
    </div>

    <AuthPanel v-if="view.name === 'login' || (needsLogin && !user)" />
    <template v-else>
      <CategoryPicker v-if="view.name === 'home'" />
      <CollegePicker v-else-if="view.name === 'colleges'" :category="view.category" :key="view.category" />
      <ListingList
        v-else-if="view.name === 'list'"
        :college="view.college"
        :category="view.category"
        :key="ui.route.path + ui.route.query"
      />
      <ListingDetail v-else-if="view.name === 'detail'" :id="view.id" :key="view.id" />
      <ListingForm v-else-if="view.name === 'form'" :id="view.id" :key="view.id || 'new'" />
      <SellerReviews v-else-if="view.name === 'seller'" :id="view.id" :key="view.id" />
      <NotificationList v-else-if="view.name === 'notifications'" />
      <InboxPage v-else-if="view.name === 'inbox'" :id="view.id" />
      <AccountPage v-else-if="view.name === 'account'" :key="user.id" />
      <MyFavorites v-else-if="view.name === 'myFavorites'" />
      <MyListings v-else-if="view.name === 'myListings'" />
      <MyRequests v-else-if="view.name === 'myRequests'" />
      <AdminPanel v-else-if="view.name === 'admin' && user?.role === 'ADMIN'" />
      <section v-else-if="view.name === 'notFound'" class="card narrow">
        <h1>페이지를 찾을 수 없습니다</h1>
        <p class="muted">주소가 바뀌었거나 없는 화면입니다.</p>
        <a class="button" href="#/">처음으로</a>
      </section>
      <p v-else class="card">관리자만 볼 수 있는 화면입니다.</p>
    </template>
  </main>
    </div>
  </div>
</template>
