# vehicle_dim

## S1 表元数据
- 全名: `common.vehicle_dim`
- 层级: DIM
- 粒度: 每车一行
- 分区: 无（全量表）
- 更新频率: 实时同步
- Owner: data-team

## S2 分区策略
- 无分区，全量维度表

## S3 字段列表

| 字段名 | 类型 | 说明 |
|--------|------|------|
| [KEY] vehicle_id | VARCHAR | 车辆唯一 ID |
| [DIM] model_name | VARCHAR | 车型名称 |
| [DIM] model_series | VARCHAR | 车型系列 |
| [DIM] city | VARCHAR | 所属城市 |
| [DIM] region | VARCHAR | 所属大区 |
| [DIM] fleet_name | VARCHAR | 车队名称 |
| [DIM] manufacture_date | DATE | 出厂日期 |
| [DIM] current_version | VARCHAR | 当前软件版本 |
| [DIM] status | VARCHAR | 状态：ACTIVE/INACTIVE/MAINTENANCE |

## S4 适用场景
- 作为维度表被事实表 JOIN，提供车型/城市/车队等分组维度
- 不适用：直接查询（维度表不含指标字段）

## S5 关联方式
- 被各事实表 JOIN ON `vehicle_id`

## S6 SQL 模板
（维度表通常不单独查询，作为 JOIN 对象使用）
