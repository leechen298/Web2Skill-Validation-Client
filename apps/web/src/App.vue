<script setup lang="ts">
import { computed } from "vue";
import { useRoute } from "vue-router";

const route = useRoute();
const selectedKeys = computed(() => [route.path]);
</script>

<template>
  <a-layout class="app-shell">
    <a-layout-header class="app-header">
      <div class="brand"><span class="brand-mark">采</span><span>企业采购协同中心</span></div>
      <a-menu :selected-keys="selectedKeys" theme="dark" mode="horizontal">
        <a-menu-item key="/table"><router-link to="/table">供应商目录</router-link></a-menu-item>
        <a-menu-item key="/form"><router-link to="/form">采购与准入申请</router-link></a-menu-item>
      </a-menu>
    </a-layout-header>
    <a-layout-content class="app-content">
      <router-view />
    </a-layout-content>
  </a-layout>
</template>
