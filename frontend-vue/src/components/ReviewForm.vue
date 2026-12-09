<script setup>
// 거래 완료 후 구매자가 남기는 후기
import { ref } from "vue";
import { api } from "../api";
import { ui, run } from "../ui";

const props = defineProps({ requestId: { type: Number, required: true } });
const emit = defineEmits(["done"]);
const rating = ref(5);
const comment = ref("");

function submit() {
  run(async () => {
    await api.review(props.requestId, rating.value, comment.value);
    emit("done");
  }, "후기를 남겼습니다. 감사합니다!");
}
</script>

<template>
  <form class="review-form" @submit.prevent="submit">
    <fieldset class="stars-input">
      <legend>판매자 평점</legend>
      <label v-for="n in 5" :key="n" :class="{ on: n <= rating }">
        <input type="radio" name="rating" :value="n" v-model="rating" />
        <span aria-hidden="true">★</span><span class="sr-only">{{ n }}점</span>
      </label>
    </fieldset>
    <label>한 줄 후기 (선택)<input v-model="comment" maxlength="300" placeholder="예: 약속 시간 잘 지켜주셨어요" /></label>
    <button :disabled="ui.busy">후기 남기기</button>
  </form>
</template>
