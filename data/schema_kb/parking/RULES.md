# 泊车域规则

## 泊车成功率计算
- 分母只算用户主动发起的泊车 session：`trigger_source = 'USER'`
- 排除系统自检 session：`trigger_source = 'SYSTEM_CHECK'` 不计入
- 分子要求 `result = 'SUCCESS'` 且 `had_takeover = false`（无中途人工接管）
- 公式：`COUNT(result='SUCCESS' AND NOT had_takeover) / COUNT(*) WHERE trigger_source='USER'`

## 泊车耗时统计
- 仅统计成功泊车（`result = 'SUCCESS'`）的耗时
- `duration_sec` 字段单位为秒
- 按车型对比时需 JOIN `vehicle_dim`

## 泊车类型
- PERPENDICULAR: 垂直泊车（最常见）
- PARALLEL: 侧方位泊车
- OBLIQUE: 斜方位泊车
- 不同类型的成功率需分开统计（难度不同）

## 时间过滤
- `parking_session_summary` 按 `session_date` (DATE) 分区
- `parking_sec_telemetry` 按 `dt` (DATE) 分区，数据量大，建议限制 1-3 天
