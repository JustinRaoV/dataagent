# parking_session_summary

## S1 表元数据
- 全名: `parking.parking_session_summary`
- 层级: DWS
- 粒度: 每次泊车 session 一行
- 分区: `session_date` (DATE)
- 更新频率: T+1 日更新
- 出数时间: 每日 08:00
- Owner: data-team

## S2 分区策略
- PARTITION BY `session_date` (DATE)

## S3 字段列表

| 字段名 | 类型 | 说明 |
|--------|------|------|
| [KEY] session_id | VARCHAR | 泊车 session 唯一 ID |
| [KEY] session_date | DATE | session 日期（分区键） |
| [DIM] vehicle_id | VARCHAR | 车辆 ID |
| [DIM] parking_type | VARCHAR | 泊车类型：PERPENDICULAR/PARALLEL/OBLIQUE |
| [DIM] trigger_source | VARCHAR | 触发来源：USER/SYSTEM_CHECK |
| [DIM] result | VARCHAR | 结果：SUCCESS/FAIL/ABORTED |
| [DIM] version | VARCHAR | 软件版本号 |
| [IDX] duration_sec | DECIMAL | 泊车耗时（秒） |
| [IDX] attempts | INTEGER | 尝试次数 |
| [IDX] had_takeover | BOOLEAN | 是否中途人工接管 |

## S4 适用场景
- 统计泊车成功率
- 按车型/版本/泊车类型对比耗时分布
- 不适用：秒级遥测明细（→ parking_sec_telemetry）

## S5 关联方式
- JOIN `vehicle_dim` ON `vehicle_id`

## S6 SQL 模板

计算上周自动泊车成功率：
```sql
SELECT
  COUNT(*) FILTER (WHERE result = 'SUCCESS' AND NOT had_takeover) AS success_cnt,
  COUNT(*) AS total_cnt,
  ROUND(COUNT(*) FILTER (WHERE result = 'SUCCESS' AND NOT had_takeover) * 100.0 / NULLIF(COUNT(*), 0), 2) AS success_rate
FROM parking.parking_session_summary
WHERE session_date >= CURRENT_DATE - INTERVAL '7 days'
  AND session_date < CURRENT_DATE
  AND trigger_source = 'USER'
```
