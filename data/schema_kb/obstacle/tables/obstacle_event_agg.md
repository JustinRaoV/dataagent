# obstacle_event_agg

## S1 表元数据
- 全名: `obstacle.obstacle_event_agg`
- 层级: DWS
- 粒度: 每车每天每类障碍物一行
- 分区: `stat_date` (DATE)
- 更新频率: T+1 日更新
- Owner: data-team

## S2 分区策略
- PARTITION BY `stat_date` (DATE)

## S3 字段列表

| 字段名 | 类型 | 说明 |
|--------|------|------|
| [KEY] vehicle_id | VARCHAR | 车辆 ID |
| [KEY] stat_date | DATE | 统计日期（分区键） |
| [DIM] obstacle_type | VARCHAR | 障碍物类别：CAR/PEDESTRIAN/CYCLIST/UNKNOWN |
| [DIM] scene | VARCHAR | 场景：DRIVING/PARKING |
| [DIM] version | VARCHAR | 软件版本号 |
| [IDX] total_detections | INTEGER | 总检测次数 |
| [IDX] false_positive_count | INTEGER | 误报次数 |
| [IDX] false_negative_count | INTEGER | 漏报次数 |
| [IDX] avg_confidence | DECIMAL | 平均置信度 |

## S4 适用场景
- 统计漏报率、误报率
- 按障碍物类别/版本对比检测效果
- 不适用：帧级明细查询（→ obstacle_frame）

## S5 关联方式
- JOIN `vehicle_dim` ON `vehicle_id`

## S6 SQL 模板

上周各类障碍物漏报率：
```sql
SELECT obstacle_type,
       SUM(false_negative_count) AS total_fn,
       SUM(total_detections) AS total_det,
       ROUND(SUM(false_negative_count) * 100.0 / NULLIF(SUM(total_detections), 0), 2) AS fn_rate
FROM obstacle.obstacle_event_agg
WHERE stat_date >= CURRENT_DATE - INTERVAL '7 days'
  AND stat_date < CURRENT_DATE
GROUP BY obstacle_type
ORDER BY fn_rate DESC
```
