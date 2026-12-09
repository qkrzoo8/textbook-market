<script setup>
import { ref } from "vue";
import { login, signup } from "../api";
import { ui, run, go } from "../ui";

const mode = ref("login");
const email = ref("");
const name = ref("");
const password = ref("");

function submit() {
  run(async () => {
    if (mode.value === "login") await login(email.value, password.value);
    else await signup(email.value, name.value, password.value);
    password.value = "";
    if (ui.route.parts[0] === "login") go("/");
  }, mode.value === "login" ? "로그인했습니다." : "회원가입을 완료했습니다. 환영합니다!");
}
</script>

<template>
  <section class="card narrow">
    <div class="tabs">
      <button :class="{ active: mode === 'login' }" class="tab" @click="mode = 'login'">로그인</button>
      <button :class="{ active: mode === 'signup' }" class="tab" @click="mode = 'signup'">회원가입</button>
    </div>
    <form @submit.prevent="submit">
      <label>이메일<input type="email" v-model="email" autocomplete="username" required maxlength="254" /></label>
      <label v-if="mode === 'signup'">이름(닉네임)<input v-model="name" required minlength="2" maxlength="20" /></label>
      <label
        >비밀번호
        <input
          type="password"
          v-model="password"
          :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
          required
          :minlength="mode === 'signup' ? 8 : 1"
          maxlength="72"
        />
        <small v-if="mode === 'signup'">8자 이상</small>
      </label>
      <button :disabled="ui.busy">{{ mode === "login" ? "로그인" : "가입하기" }}</button>
    </form>
  </section>
</template>
