<script setup>
// 내 정보: 이름 변경, 비밀번호 변경
import { ref } from "vue";
import { getSession, rename, changePassword } from "../api";
import { ui, run } from "../ui";

const user = getSession().user;
const name = ref(user.name);
const current = ref("");
const next = ref("");
const confirmPw = ref("");

const saveName = () => run(() => rename(name.value), "이름을 바꿨습니다.");
function savePassword() {
  if (next.value !== confirmPw.value) {
    ui.message = "새 비밀번호 확인이 일치하지 않습니다.";
    ui.kind = "error";
    return;
  }
  run(async () => {
    await changePassword(current.value, next.value);
    current.value = next.value = confirmPw.value = "";
  }, "비밀번호를 바꿨습니다.");
}
</script>

<template>
  <section class="card narrow">
    <h1>내 정보</h1>
    <p class="muted">{{ user.email }} <span v-if="user.role === 'ADMIN'" class="chip">관리자</span></p>
    <form @submit.prevent="saveName">
      <label>이름(닉네임)<input v-model="name" required minlength="2" maxlength="20" /></label>
      <button :disabled="ui.busy">이름 저장</button>
    </form>
  </section>
  <section class="card narrow">
    <h2>비밀번호 변경</h2>
    <form @submit.prevent="savePassword">
      <label>현재 비밀번호<input type="password" v-model="current" autocomplete="current-password" required /></label>
      <label>새 비밀번호 <small>8자 이상</small>
        <input type="password" v-model="next" autocomplete="new-password" required minlength="8" maxlength="72" />
      </label>
      <label>새 비밀번호 확인<input type="password" v-model="confirmPw" autocomplete="new-password" required /></label>
      <button :disabled="ui.busy">비밀번호 변경</button>
    </form>
  </section>
</template>
