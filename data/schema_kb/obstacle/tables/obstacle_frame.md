# obstacle_frame

## S1 表元数据
- 全名: `obstacle.obstacle_frame`
- 层级: DWD
- 粒度: 每帧每个障碍物一行
- 分区: `dt` (DATE)
- 更新频率: T+1 日更新
- Owner: data-team

## S2 分区策略
- PARTITION BY `dt` (DATE)
- 数据量极大，必须严格限制分区范围

## S3 字段列表

| 字段名 | 类型 | 说明 |
|--------|------|------|
| [KEY] frame_id | VARCHAR | 帧 ID |
| [KEY] obstacle_id | VARCHAR | 障碍物实例 ID |
| [KEY] dt | DATE | 日期分区键 |
| [DIM] vehicle_id | VARCHAR | 车辆 ID |
| [DIM] obstacle_type | VARCHAR | 障碍物类别 |
| [IDX] confidence | DECIMAL | 置信度 0-1 |
| [IDX] distance_m | DECIMAL | 距离（米） |
| [IDX] lat | DECIMAL | 纬度 |
| [IDX] lng | DECIMAL | 经度 |

## S4 适用场景
- 回放某帧的障碍物检测详情
- 不适用：统计漏报率/误报率（→ obstacle_event_agg）

## S5 关联方式
- JOIN `vehicle_dim` ON `vehicle_id`

## S6 SQL 模板

```sql
SELECT obstacle_type, confidence, distance_m
FROM obstacle.obstacle_frame
WHERE vehicle_id = 'VH001' AND dt = '2026-06-01'
ORDER BY frame_id
LIMIT 100
```
