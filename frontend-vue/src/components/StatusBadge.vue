<script setup>
import { LISTING_LABEL, REQUEST_LABEL } from "../api";
const props = defineProps({ status: { type: String, required: true }, kind: { type: String, default: "listing" } });
const label = () => (props.kind === "listing" ? LISTING_LABEL : REQUEST_LABEL)[props.status] || props.status;
</script>
<template>
  <span :class="['badge', status.toLowerCase()]">{{ label() }}</span>
</template>
