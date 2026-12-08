/**
 * LLM 供应商预设表（卡 S1-A；JC#2 迁 @inkforge/shared 承载——本文件保留模块路径作 re-export 层，消费端零改动）。
 * 真值源=packages/shared/src/llm-presets.ts；未命中 id 一律回落 custom（缺省=custom 语义）。
 */
export { PROVIDER_PRESETS, getPreset } from '@inkforge/shared';
export type { LlmProtocol, ProfileCapabilityOverride, ProviderPreset } from '@inkforge/shared';
