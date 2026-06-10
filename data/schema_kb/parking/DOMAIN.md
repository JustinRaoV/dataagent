# 泊车域 (parking)

## 描述
泊车场景数据，覆盖泊车秒级遥测、单次泊车 session 汇总（耗时/成功标志/参数）。

## 边界
- 属于本域：泊车过程的遥测数据、泊车 session 级汇总
- 不属于本域：行车过程数据（→ driving 域）

## 可用表

| 表名 | 层级 | 说明 |
|------|------|------|
| `parking_sec_telemetry` | DWD | 泊车秒级原表 |
| `parking_session_summary` | DWS | 单次泊车 session 汇总 |

## 选表路由

| 问题类型 | 推荐表 | 说明 |
|----------|--------|------|
| 泊车成功率/泊车耗时/泊车次数 | `parking_session_summary` | 优先用汇总表 |
| 泊车过程中的具体遥测值 | `parking_sec_telemetry` | 仅在需要秒级明细时使用 |

## 优先级
DWS > DWD
